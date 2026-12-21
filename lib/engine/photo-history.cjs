// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
// Read-only compatibility for old Pipi records. These markers never form
// part of a new shot. Both the whole header and its matching end are required.
function readHeader(header){
  if(/^严格保持参考图[1-8](?:、[1-8])*中(?:同一)?人物特征$/u.test(header))
    return {multiPerson:false,end:'再次强调：人物的脸必须与旧样图一致'};
  if(/^严格保持每位人物的身份识别特征（参考图[1-8](?:、[1-8])+）$/u.test(header))
    return {multiPerson:true,end:'再次强调：每位人物的脸必须与旧样图一致'};
  const match=/^严格保持参考图([1-8])对应人物的长相。以脸部轮廓、下巴形状、双眼间距和口鼻位置识别角色。脸部参考图只用来认长相。身份参考图不决定打光、构图、画风和修饰效果。(?:参考图[1-8](?:、[1-8])?只补主参考图看不到的脸部角度和遮挡细节，不能把几张脸合成一个新长相。)?(?:同框的另一人按参考图([1-8])识别。两个人的脸和衣服分别对应，不能互换。)?让眉眼、视线和嘴角跟随这次的动作和心情，无需模仿样片里的神情。$/u.exec(header);
  if(!match)return null;
  const [,main,guest]=match;
  const end=guest?'身份复核：角色对照参考图'+main+'，另一人对照参考图'+guest+'，各自应能单独认出。'
    :'身份复核：即使换了角度和表情，仍能从五官和下颌认出参考图'+main+'里的本人。';
  return {end,long:true,multiPerson:Boolean(guest)};
}
function groupSuffix(body){
  return body.match(/\n最后一张参考图为本组首张成片，只延续可见衣服、主体与环境；(?:原始身份图继续决定人物长相，)?本张角度动作表情以本张方案为准。$/u)?.[0]||'';
}
module.exports={readHeader,groupSuffix};
