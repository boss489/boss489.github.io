(() => {
  'use strict';
  const $ = (sel, parent=document) => parent.querySelector(sel);
  const all = (sel, parent=document) => Array.from(parent.querySelectorAll(sel));
  const root = document.documentElement;
  const dark = () => root.dataset.theme === 'dark';
  const theme = $('#theme');
  theme.setAttribute('aria-pressed', dark());
  theme.addEventListener('click', () => {
    root.dataset.theme = dark() ? 'light' : 'dark';
    theme.setAttribute('aria-pressed', dark());
    try { localStorage.setItem('boss489-theme', root.dataset.theme); } catch {}
    const frame = $('.utterances-frame');
    if (frame) frame.contentWindow.postMessage({type:'set-theme', theme: dark()?'github-dark':'github-light'}, 'https://utteranc.es');
  });
  const menu = $('#menu');
  const nav = $('#primary');
  function showNav(on) {
    menu.setAttribute('aria-expanded',on);
    nav.classList.toggle('open',on);
  }
  menu.addEventListener('click', () => showNav(!nav.classList.contains('open')));
  document.addEventListener('click', ev => {
    if (!menu.contains(ev.target)) showNav(false);
  });
  document.addEventListener('keydown', ev => {
    if (ev.key === 'Escape' && nav.classList.contains('open')) {showNav(false);menu.focus();}
    if (ev.ctrlKey || ev.altKey || ev.metaKey || ev.target.matches('input,textarea,[contenteditable]')) return;
    if (ev.key === '/') {
      ev.preventDefault();
      if ($('.searchbar input')) $('.searchbar input').focus();
      else $('.tools a').click();
    }
  });
  const fragment = () => {
    try {return decodeURIComponent(location.hash.substring(1));} catch {return '';}
  };
  const directory = $('[data-dir]');
  if (directory) {
    const byTag=directory.dataset.dir==='tags';
    const normalize=s=>s.toLowerCase().normalize('NFC').trim();
    const chips=all('[data-filter]');
    const input=$('.searchbar input');
    const label=$('#selected-name');
    const more=$('.more');
    const empty=$('.empty');
    const status=$('.search-status');
    const rows=all('.row').map(element=>({
      element, topics:element.dataset.topics.split(' '), year:$('time',element).dateTime.slice(0,4),
      tags:element.dataset.tags.split(' '),
      title:normalize($('h3',element).textContent),
      text:normalize(element.textContent+' '+element.dataset.tags),
      content:'', lower:''
    }));
    let limit=20, indexState='idle', timer;
    // Load the body index only when a reader starts a search.
    async function loadIndex() {
      if (indexState!=='idle') return;
      indexState='loading';
      try {
        const response=await fetch(input.form.dataset.source);
        if(!response.ok) throw Error('index');
        const corpus=await response.json();
        for(const row of rows) {
          row.content=(corpus[row.element.getAttribute('href')] || '').normalize('NFC');
          row.lower=row.content.toLowerCase();
        }
        indexState='done';
      } catch {indexState='failed';}
      update();
    }
    function snippet(row,term) {
      const i=row.lower.indexOf(term);
      if(i<0) return;
      const start=Math.max(0,i-38),end=i+term.length+78;
      const sample=document.createElement('p');
      const hit=document.createElement('mark');
      hit.textContent=row.content.slice(i,i+term.length);
      sample.className='excerpt-match';
      sample.append((start?'… ':'')+row.content.slice(start,i),hit,row.content.slice(i+term.length,end)+(end<row.content.length?' …':''));
      $('.row-text',row.element).append(sample);
    }
    function update() {
      const selected=chips.find(chip=>chip.hash===location.hash) || chips.find(chip=>!chip.dataset.filter);
      const key=selected.dataset.filter;
      chips.forEach(chip=>{
        if(chip===selected) chip.setAttribute('aria-current','true');
        else chip.removeAttribute('aria-current');
      });
      if(label) label.textContent=key ? ($('strong',selected)||selected).textContent : '전체 글';
      const terms=normalize(input?.value||'').split(/\s+/).filter(Boolean);
      if(terms.length) loadIndex();
      const pending=terms.length && indexState==='loading';
      if(status) {
        status.hidden=!terms.length || indexState==='done';
        status.textContent=pending?'본문 검색 중…':'본문을 불러오지 못해 제목, 요약, 태그에서만 검색했습니다.';
      }
      const results=[];
      for(const row of rows) {
        row.element.hidden=true;
        $('.excerpt-match',row.element)?.remove();
        if(key && !(byTag ? row.tags.includes(key) : row.topics.includes(key) || row.year===key)) continue;
        if(!terms.every(t=>row.text.includes(t)||row.lower.includes(t))) continue;
        const onlyBody=terms.find(t=>!row.text.includes(t));
        const rank=onlyBody?2:terms.every(t=>row.title.includes(t))?0:1;
        results.push({row,rank,onlyBody});
      }
      // In a topic view keep dedicated articles first, then follow the course order.
      const courseOrder=row=>{
        const url=row.element.getAttribute('href');
        if(!url.includes('/aws-backend/')) return '';
        if(url.endsWith('/roadmap/')) return '1';
        if(url.endsWith('/overview/')) return '2';
        return '3'+url;
      };
      results.sort((a,b)=>{
        if(a.rank!==b.rank) return a.rank-b.rank;
        if(!label || !key) return 0;
        const x=courseOrder(a.row),y=courseOrder(b.row);
        return x<y?-1:x>y?1:0;
      });
      const group=document.createDocumentFragment();
      for(const {row,onlyBody} of results.slice(0,limit)) {
        if(onlyBody) snippet(row,onlyBody);
        row.element.hidden=false;
        group.append(row.element);
      }
      $('.rows').prepend(group);
      const n=results.length;
      $('.count').textContent=n+'편';
      empty.hidden=!!pending || n!==0;
      more.hidden=n<=limit;
      more.textContent='더 보기 ('+Math.min(limit,n)+' / '+n+')';
    }
    function reset() {
      clearTimeout(timer);
      limit=20;
      if(input) input.value=new URL(location.href).searchParams.get('q')||'';
      update();
    }
    if(input) {
      input.addEventListener('input',()=>{
        const url=new URL(location.href);
        if(input.value) url.searchParams.set('q',input.value);
        else url.searchParams.delete('q');
        history.replaceState(null,'',url);
        limit=20;
        clearTimeout(timer);
        timer=setTimeout(update,100);
      });
      input.form.addEventListener('submit',ev=>{ev.preventDefault();clearTimeout(timer);update();});
    }
    chips.forEach(chip=>chip.addEventListener('click',ev=>{
      if(ev.metaKey||ev.ctrlKey||ev.shiftKey||ev.altKey) return;
      ev.preventDefault();
      const url=new URL(location.href);
      url.hash=chip.hash;
      if(url.href!==location.href) history.pushState(null,'',url);
      reset();
    }));
    more.addEventListener('click',()=>{
      const firstAdded=limit;
      limit+=20;update();
      $('.rows').querySelectorAll('a:not([hidden])')[firstAdded]?.focus({preventScroll:true});
    });
    $('button',empty).addEventListener('click',()=>{history.pushState(null,'',location.pathname);reset();input?.focus();});
    window.addEventListener('hashchange',reset);
    window.addEventListener('popstate',reset);
    reset();
  }
  if ($('.units')) {
    const units=all('.units details');
    const expand=$('#expand');
    const label=()=> {expand.textContent=units.every(u=>u.open)?'모두 접기':'모두 펼치기';};
    const openSection=()=>{
      const id=fragment().toLowerCase();
      if(id==='part-11-17'){document.getElementById('part-11')?.scrollIntoView();return;}
      const target=units.find(u=>u.id===id || u.id==='part-'+(id.match(/^part-(\d+)-/)?.[1]||'').padStart(2,'0'));
      if(target) {
        units.forEach(u=>u.open=(u===target));target.scrollIntoView({block:'start'});
      }
    };
    units.forEach(u=>u.addEventListener('toggle',label));
    expand.addEventListener('click',()=> {
      const next=!units.every(u=>u.open);
      units.forEach(u=>u.open=next);label();
    });
    window.addEventListener('hashchange',openSection);
    openSection();
  }
  all('.prose pre').forEach(pre=>{
    const frame=document.createElement('div');
    frame.className='snippet';
    pre.before(frame);frame.append(pre);
    const button=document.createElement('button');
    button.type='button';button.textContent='코드 복사';
    setupCopy(button,pre.textContent);frame.append(button);
  });
  const body=$('[data-body]');
  if(!body) return;
  const first=body.firstElementChild;
  const sameTitle=s=>s.toLowerCase().replace(/[\s.]+/g,'');
  if(first && (first.tagName==='H1' || first.tagName==='H2')) {
    const name = sameTitle($('#page-title').textContent);
    const text = sameTitle(first.textContent);
    if(name===text || text===name+'메모' || (first.tagName==='H1' && (name.startsWith(text+'-') || text.startsWith('ckad(')))) {
      const anchor = document.createElement('span');
      if (first.id) anchor.id = first.id;
      $('.posthead').prepend(anchor);
      first.remove();
    }
  }
  const hasPrimary = !!$(':scope > h1',body);
  all(':scope > h1, :scope > h2',body).forEach(heading=>{
    if(!hasPrimary) return;
    const target = document.createElement(heading.tagName==='H1'?'h2':'h3');
    target.id = heading.id;
    target.append(...Array.from(heading.childNodes));
    heading.replaceWith(target);
  });
  const headings=all(':scope > h2, :scope > h3',body);
  const toc=$('.toc');
  const links=[];
  if(headings.length>1) {
    toc.hidden=false;
    toc.open=matchMedia('(min-width:931px)').matches;
    headings.forEach((heading,i)=>{
      if(!heading.id) heading.id='title-'+i;
      const a=document.createElement('a');
      a.textContent=heading.textContent;
      a.href='#'+encodeURIComponent(heading.id);
      if(heading.tagName==='H3') a.className='subitem';
      $('nav',toc).append(a);links.push(a);
      a.addEventListener('click',()=>{if(matchMedia('(max-width:930px)').matches) toc.open=false;});
    });
  }
  let active=-1,pending=false;
  const bar=$('.progress');
  function readProgress() {
    pending=false;
    const total=Math.max(1,body.getBoundingClientRect().bottom+scrollY-innerHeight);
    bar.style.transform='scaleX('+Math.min(1,Math.max(0,scrollY/total))+')';
    if(!links.length) return;
    const index=Math.max(0,headings.findLastIndex(h=>h.getBoundingClientRect().top<=135));
    if(index!==active) {
      links[active]?.removeAttribute('aria-current');
      links[index].setAttribute('aria-current','location');active=index;
      const nav=links[index].parentElement;
      const rect=links[index].getBoundingClientRect(), list=nav.getBoundingClientRect();
      if(toc.open && (rect.top<list.top || rect.bottom>list.bottom)) nav.scrollTop+=rect.top-list.top-40;
    }
  }
  function schedule(){if(!pending){pending=true;requestAnimationFrame(readProgress);}}
  window.addEventListener('scroll',schedule,{passive:true});
  window.addEventListener('resize',schedule);
  window.addEventListener('load',schedule);
  schedule();
  function setupCopy(button, text) {
    const old=button.textContent;
    button.addEventListener('click',async()=>{
      try {await navigator.clipboard.writeText(text);button.textContent='복사 완료';}
      catch { window.prompt('아래 내용을 복사해 주세요.',text); }
      setTimeout(()=>button.textContent=old,1600);
    });
  }
  const share=$('.copy-link');
  setupCopy(share, share.dataset.url);
  const comments=$('#comments');
  if(comments) {
    const script=document.createElement('script');
    script.src='https://utteranc.es/client.js';
    script.setAttribute('repo',comments.dataset.repo);
    script.setAttribute('issue-term','pathname');
    script.setAttribute('theme',dark()?'github-dark':'github-light');
    script.crossOrigin='anonymous';script.async=true;
    comments.append(script);
  }
})();
