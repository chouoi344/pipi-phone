// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const {checkAbort}=require('../../public/network-request.js');
const fs=require('node:fs'),path=require('node:path');
const {fail,text}=require('../state.cjs');
const Models=require('./models.cjs'),AI=require('../providers.cjs');
const {visibleText,looksDrafted}=require('./response.cjs');

const modes={chat:['basic','vision','tools'],image:['list','generate'],stt:['transcribe','voice-understanding'],
  tts:['synthesize'],embedding:['basic'],rerank:['basic'],decision:['basic']};
const generating=new Set();
const png='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAADUlEQVQImWMwCsj7DwADmAHwphbYCgAAAABJRU5ErkJggg==';
const probe={type:'function',function:{name:'read_probe',description:'Read the test status.',parameters:{type:'object',properties:{},additionalProperties:false}}};

async function testConnection(state,modelId,{signal,onUsage,testMode,confirmPaidTest}={}){
  checkAbort(signal);
  modelId=text(modelId,100);
  const draft=structuredClone(state),ai=Models.migrate(draft);
  const model=ai.models.find(model=>model.id===modelId);
  if(!model)fail('找不到要测试的模型',404,'NOT_FOUND');
  const kind=model.kind;
  testMode??=modes[kind]?.[0];
  if(!modes[kind]?.includes(testMode))fail('此模型不支持该测试方式',422,'UNSUPPORTED_TEST');
  if(testMode==='generate'&&confirmPaidTest!==true)fail('生成测试图片可能产生费用，请先确认',422,'PAID_TEST_CONFIRMATION_REQUIRED');
  // These assignments exist only in this request's copy. Each adapter must use
  // the selected model, including models that are not currently assigned a use.
  model.enabled=true;
  ai.assign[kind]=modelId;
  ai.assign.chatFallbacks=[];
  const records=[],options={signal,retry:false,onUsage:record=>{records.push(record);}};
  let successful=false,failure;
  const started=Date.now();
  try{
    const result={kind,modelId,testMode,ok:true};
    switch(kind){
      case 'chat':{
        const vision=testMode==='vision',tools=testMode==='tools';
        if(vision||tools){
          delete model.discovery;
          model.capabilities=[...new Set([...model.capabilities,tools?'tool_use':'image'])];
        }
        const content=vision?[{type:'text',text:'Describe the attached image in one word.'},{type:'image_url',image_url:{url:png}}]:
          tools?'Call read_probe once with an empty JSON object.':'Reply with OK.';
        const response=await Models.call(draft,{...options,probe:true,modelId,messages:[{role:'user',content}],...(tools&&{tools:[probe],toolChoice:'required'})});
        if(tools){
          const calls=response.message.tool_calls,fn=calls?.[0]?.function;
          if(calls?.length!==1||fn?.name!==probe.function.name||Object.keys(JSON.parse(fn.arguments)).length)
            fail('模型未按要求返回只读测试工具调用',502,'PROVIDER_RESPONSE');
          result.detail='收到有效的只读工具调用，未执行任何动作';
          break;
        }
        const answer=visibleText(response.message).trim();
        if(!answer)fail('模型服务没有返回测试文本',502,'PROVIDER_RESPONSE');
        result.detail=looksDrafted(answer)?
          '已连通，但回复里混入了没有标记的思考内容。聊天时会清理明显的部分，仍可能漏出，可换用其他渠道或型号。':answer.slice(0,400);
        break;
      }
      case 'image':{
        const c=Models.resolve(draft,'image');
        if(testMode==='list'){
          const items=await Models.directory({...c,authProtocol:c.sourceProtocol},signal);
          result.listed=items.some(entry=>Models.directoryId(entry)===c.model);
          result.detail=(result.listed?'列表中有此型号':'列表中未找到此型号')+'，未调用生图';
          break;
        }
        const lock=JSON.stringify([new URL(c.baseUrl).href,c.model]);
        // A connection test only authorizes one output, even for a draft
        // with a provider-specific batch size.
        const extra=(model.extraBody??={});
        for(const field of ['n','num_images','batch_size','num_outputs'])if(Object.hasOwn(extra,field))extra[field]=1;
        if(extra.generationConfig?.candidateCount!=null)extra.generationConfig.candidateCount=1;
        if(extra.parameters?.n!=null)extra.parameters.n=1;
        if(generating.has(lock))fail('此模型正在生成测试图片，请勿重复提交',409,'MODEL_TEST_BUSY');
        generating.add(lock);
        try{
          result.image=await AI.generateImage(draft,'画一只放在白色桌面上的蓝色杯子。',{...options,
            onImageInfo:({width,height})=>Object.assign(result,{width,height})});
          if(!result.width||!result.height)fail('无法验证测试图片尺寸',502,'PROVIDER_RESPONSE');
          result.detail='实际生成 '+result.width+' × '+result.height+' 像素';
        }finally{generating.delete(lock);}
        break;
      }
      case 'stt':{
        const sample=fs.readFileSync(path.join(__dirname,'assets/model-test.wav'));
        const audio='data:audio/wav;base64,'+sample.toString('base64');
        if(testMode==='voice-understanding'){
          ai.assign.voiceUnderstanding=modelId;
          const parsed=await AI.understandVoice(draft,audio,{...options,modelId,requireEmotion:true});
          if(!parsed.text?.trim())fail('语音理解 JSON 缺少转写原文',502,'PROVIDER_RESPONSE');
          result.understanding=parsed;
          result.detail=parsed.text.slice(0,400);
          break;
        }
        const answer=await AI.transcribe(draft,audio,options);
        if(!answer.trim())fail('语音服务没有返回测试转写',502,'PROVIDER_RESPONSE');
        result.detail=answer.slice(0,400);
        break;
      }
      case 'tts':{
        const speech=Models.resolve(draft,'tts',{modelId});
        let voice=speech.voice?.trim();
        result.usedTemporaryVoice=false;
        if(!voice&&require('../provider-native.cjs').requiresVoice(speech)){
          const {voices}=await AI.listSpeechVoices(draft,{signal});
          voice=voices.find(item=>item.category==='default')?.voice_id||voices[0]?.voice_id;
          if(!voice)fail('没有可用的试听音色，请先填写默认音色 ID',422,'PROVIDER_UNCONFIGURED');
          result.usedTemporaryVoice=true;
          result.temporaryVoiceId=voice;
        }
        result.voiceId=voice||'alloy';
        result.ready=!result.usedTemporaryVoice;
        result.detail=result.ready?'语音合成成功':'仅用临时音色试听成功；正式发语音前请先填写默认音色 ID';
        result.audio=await AI.speak(draft,'你好，这是语音连接测试。',{...options,modelId,voice:result.voiceId});
        break;
      }
      case 'decision':{
        const answer=await require('./system-one.cjs').testConnection(draft,{...options,modelId});
        result.detail=`返回完整度评分 ${answer.probability}`;
        break;
      }
      case 'embedding':{
        const vector=await Models.embed(draft,'这是一条模型连接测试。',options);
        if(!vector?.length)fail('嵌入模型没有返回非空向量',502,'PROVIDER_RESPONSE');
        result.dimensions=vector.length;
        result.detail=`返回 ${vector.length} 维向量`;
        break;
      }
      case 'rerank':{
        const order=await Models.rerank(draft,'水果',['苹果是一种水果。','火车是一种交通工具。'],{...options,topN:2});
        if(!order.length)fail('重排序模型没有返回有效顺序',502,'PROVIDER_RESPONSE');
        result.detail='返回顺序：'+order.map(item=>item.index+1).join('、');
        break;
      }
      default:fail('此模型类型不支持连接测试',422,'UNSUPPORTED_TEST');
    }
    checkAbort(signal);
    successful=true;
    return result;
  }catch(error){
    if(error.upstreamStatus||['PROVIDER_TIMEOUT','PROVIDER_NETWORK'].includes(error.code))error.message=AI.formatDiagnostic(error,ai.sources.find(source=>source.id===model.sourceId)?.key);
    failure=error;throw error;
  }finally{
    for(const record of records)if(onUsage)await onUsage({...record,purpose:'test',success:record.success&&successful,error:record.success&&!successful?require('./usage.cjs').safeError(failure):record.error,durationMs:Number.isFinite(record.durationMs)?record.durationMs:Date.now()-started});
  }
}

module.exports={testConnection};
