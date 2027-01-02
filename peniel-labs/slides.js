const hero=document.querySelector('#feature'),cards=[...document.querySelectorAll('.cards button')];
const titles=['ROAD HAVOC','INK RIVALS','몽글몽글 ASMR 공방'];
const lines=[hero.querySelector('p').textContent,'열 명의 격투가와 함께 열 개의 막을 돌파하세요.','슬라임부터 왁뿌볼까지, 나만의 장난감을 만들고 소리를 즐겨보세요.'];
let active=0, start;
function move(delta){
 active=(active+delta+cards.length)%cards.length;
 const a=cards[active];
 hero.querySelector('.back').src=a.querySelector('img').src;
 hero.querySelector('h1').textContent=titles[active];
 hero.classList.toggle('ko',active===2);
 hero.querySelector('p').textContent=lines[active];

 hero.querySelector('#number').textContent='0'+(active+1);
 hero.querySelector('.line div').style.transform='translateX('+active*100+'%)';
}
hero.querySelectorAll('.controls button').forEach((b,i)=>b.onclick=()=>move(i?1:-1));
hero.addEventListener('keydown',e=>{if(e.key==='ArrowRight')move(1);if(e.key==='ArrowLeft')move(-1)});
hero.addEventListener('touchstart',e=>start=e.touches[0],{passive:true});
hero.addEventListener('touchend',e=>{if(!start)return;const t=e.changedTouches[0],x=start.clientX-t.clientX;if(Math.abs(x)>55&&Math.abs(x)>Math.abs(t.clientY-start.clientY)*1.5)move(Math.sign(x));start=null},{passive:true});

const detail=document.querySelector('dialog');
const descriptions=[
 '레이스에서 받은 상금으로 차량을 구입하고 튜닝하세요. 월드 투어에서는 해안 도시부터 용암 지대까지 10개 지역을 달리며 보스와 겨룹니다. 자유 주행에서는 순위 걱정 없이 코스를 익힐 수 있습니다.',
 '먹으로 그린 듯한 열 명의 격투가가 저마다 다른 공격을 펼칩니다. 상대와 거리를 조절하며 연속기를 잇고, 강력한 일격으로 벽을 부숴 다음 전장으로 넘어가세요.',
 '왁뿌볼을 깨고, 말랑이를 누르고, 철판 위에서 아이스크림을 말아 보세요. 점수도 시간 제한도 없는 공방에서 색과 토핑을 고르고 직접 만든 작품을 모을 수 있습니다.'
];
function show(i){
 detail.querySelector('img').src=cards[i].querySelector('img').src;
 detail.querySelector('h2').textContent=cards[i].querySelector('h3').firstChild.textContent.trim();
 detail.querySelector('p').textContent=descriptions[i];
 detail.showModal();
}
cards.forEach((c,i)=>c.onclick=()=>show(i));
hero.querySelector('.play').onclick=()=>show(active);
detail.querySelector('button').onclick=()=>detail.close();
detail.onclick=e=>{if(e.target===detail)detail.close()};
