export const CATEGORY_ICONS={all:'✦',pool:'🤝',fixed:'🎁',wheel:'🎡',auction:'🔨'};
export const points=value=>Number(value||0).toLocaleString();

export function rewardArt(reward){
 const name=reward.name.toLowerCase();
 const subject=name.includes('donut')?'donuts':name.includes('breakfast')?'breakfast':
  name.includes('pie')?'pie':name.includes('dress')?'outfit':name.includes('ask me anything')?'microphone':reward.type==='wheel'?'wheel':null;
 return subject?`/rewards/art-${subject}.webp`:null;
}

export function rewardStatus(entry){
 if(entry.refunded)return 'Points returned';
 if(entry.fulfilled)return 'Completed';
 if(entry.auction_won)return 'Won · Awaiting fulfillment';
 if(entry.kind==='bid')return 'Points reserved for bid';
 if(entry.kind==='contribute')return 'Contribution received';
 return 'Awaiting fulfillment';
}

export function auctionOpen(reward,now=Date.now()){
 const close=reward.auction?.closes_at||reward.closes_at;
 return reward.type==='auction'&&reward.active&&reward.status==='published'&&
  !['canceled','fulfilled'].includes(reward.fulfillment)&&!reward.auction?.settled&&
  (!reward.opens_at||Date.parse(reward.opens_at)<=now)&&close&&Date.parse(close)>now;
}
