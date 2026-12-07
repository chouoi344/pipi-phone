// SPDX-License-Identifier: MIT
'use strict';
function create({
  Time,cropConfig,enumOf,fail,find,role,
}){
  return function apply(s,type,p,now){
    switch(type){
      case 'farm.plant':{
        const farm=p.roleId===undefined?s.farm:s.farm.friends[role(s,p.roleId).id],plot=find(farm.plots,p.plotId,'地块'),crop=enumOf(p.crop,['carrot','tomato']);
        if(plot.crop)fail('该地块已有作物');
        if(farm.seeds<1)fail('种子不足');
        farm.seeds--;
        Object.assign(plot,{
          crop,plantedAt:Date.now(),readyAt:Date.now()+cropConfig[crop].durationMs
        });
        break;
      }
      case 'farm.harvest':{
        const farm=p.roleId===undefined?s.farm:s.farm.friends[role(s,p.roleId).id],plot=find(farm.plots,p.plotId,'地块');
        if(!plot.crop||Date.now()<plot.readyAt)fail('作物尚未成熟');
        farm.coins+=cropConfig[plot.crop].reward;
        farm.seeds+=2;
        Object.assign(plot,{
          crop:null,plantedAt:null,readyAt:null
        });
        break;
      }
      case 'farm.water':{
        const friend=role(s,p.roleId),farm=s.farm.friends[friend.id];
        const today=Time.dayKey(now,s.settings.timezone||'UTC');
        s.farm.visits=s.farm.visits.filter(x=>x.date>=Time.addDays(today,-29));
        if(s.farm.visits.some(x=>x.roleId===p.roleId&&x.date===today))fail('今天已经帮该朋友浇水');
        const plot=p.plotId===undefined?farm.plots.find(p=>p.crop&&p.readyAt>now):find(farm.plots,p.plotId,'地块');
        if(!plot?.crop||plot.readyAt<=now)fail('好友没有需要浇水的作物，请先在其农场播种');
        plot.readyAt=Math.max(now,plot.readyAt-60000);
        s.farm.visits.push({
          roleId:p.roleId,date:today,plotId:plot.id
        });
        s.farm.coins+=5;
        break;
      }
      default:return false;
    }
    return true;
  };
}
module.exports={create};
