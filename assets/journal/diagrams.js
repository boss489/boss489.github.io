/* Mermaid 13.0.0, served locally; sources stay available if rendering fails. */
(async () => {
  'use strict';
  const codes = [...document.querySelectorAll('.prose code.language-mermaid')];
  if (!codes.length) return;
  const dialog = document.createElement('dialog');
  dialog.className = 'diagram-dialog diagram';
  dialog.setAttribute('aria-label', '다이어그램 확대');
  dialog.innerHTML = '<div class="diagram-toolbar"><strong>다이어그램 확대</strong><button type="button" data-zoom="0.8" aria-label="축소">−</button><button type="button" data-zoom="1.25" aria-label="확대">＋</button><button type="button" data-close>닫기</button></div><div class="diagram-scroll" tabindex="0" role="region" aria-label="확대된 다이어그램. 상하좌우로 스크롤할 수 있습니다."></div>';
  document.body.append(dialog);
  const expanded = dialog.querySelector('.diagram-scroll');
  const showStart = region => {
    const node = region.querySelector('svg .node');
    if (!node) return;
    const bounds = node.getBoundingClientRect();
    region.scrollLeft += bounds.left - region.getBoundingClientRect().left - (region.clientWidth - bounds.width) / 2;
  };
  let zoom = 1, opener;
  dialog.querySelector('[data-close]').addEventListener('click', () => dialog.close());
  dialog.addEventListener('click', ev => { if (ev.target === dialog) dialog.close(); });
  dialog.addEventListener('close', () => { expanded.replaceChildren(); opener?.focus(); });
  dialog.querySelectorAll('[data-zoom]').forEach(button => button.addEventListener('click', () => {
    zoom = Math.max(.3, Math.min(3, zoom * Number(button.dataset.zoom)));
    expanded.firstElementChild.style.width = expanded.firstElementChild.viewBox.baseVal.width * zoom + 'px';
  }));
  await document.fonts.ready;
  if (window.mermaid) mermaid.initialize({
    startOnLoad: false, securityLevel: 'strict', theme: 'base',
    fontFamily: 'Pretendard, "Apple SD Gothic Neo", Arial, sans-serif',
    themeVariables: { fontSize: '18px' },
    flowchart: { htmlLabels: false, useMaxWidth: false, wrappingWidth: 260, nodeSpacing: 35, rankSpacing: 48 },
    sequence: { useMaxWidth: false, wrap: true, actorMargin: 65, messageMargin: 42, mirrorActors: false }
  });
  for (const [index, code] of codes.entries()) {
    const source = code.textContent;
    const pre = code.closest('pre');
    const snippet = pre.closest('.snippet') || pre;
    const figure = document.createElement('figure');
    figure.className = 'diagram';
    figure.dataset.diagram = 'loading';
    const caption = document.createElement('figcaption');
    caption.className = 'diagram-toolbar';
    const label = document.createElement('span');
    label.textContent = '다이어그램 · 좌우로 스크롤할 수 있습니다.';
    const open = document.createElement('button');
    open.type = 'button'; open.textContent = '크게 보기'; open.disabled = true;
    caption.append(label, open);
    const canvas = document.createElement('div');
    canvas.className = 'diagram-scroll'; canvas.tabIndex = 0;
    canvas.setAttribute('role', 'region');
    canvas.setAttribute('aria-label', '다이어그램. 좌우로 스크롤할 수 있습니다.');
    const details = document.createElement('details');
    details.className = 'diagram-source';
    const summary = document.createElement('summary');
    summary.textContent = '원본 코드 보기';
    details.append(summary);
    snippet.before(figure); details.append(snippet); figure.append(caption, canvas, details);
    try {
      if (!window.mermaid) throw Error('Mermaid unavailable');
      const { svg, bindFunctions } = await mermaid.render('journal-diagram-' + index, source);
      canvas.innerHTML = svg;
      bindFunctions?.(canvas);
      const drawing = canvas.querySelector('svg');
      // Mermaid leaves message labels transparent over intervening lifelines.
      drawing.querySelectorAll('text.messageText, text.loopText, text.sectionTitle').forEach(text => {
        const box = text.getBBox(), background = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
        for (const [name, value] of Object.entries({ x: box.x - 3, y: box.y - 1, width: box.width + 6, height: box.height + 2, class: 'diagram-label-bg', 'aria-hidden': 'true' })) background.setAttribute(name, value);
        if (text.hasAttribute('transform')) background.setAttribute('transform', text.getAttribute('transform'));
        text.before(background);
      });
      const width = drawing.viewBox.baseVal.width;
      drawing.style.width = `min(100%, ${width}px)`;
      drawing.style.minWidth = width * .85 + 'px';
      drawing.style.maxWidth = 'none';
      drawing.style.height = 'auto';
      new ResizeObserver(() => showStart(canvas)).observe(canvas);
      drawing.setAttribute('role', 'img');
      if (!drawing.hasAttribute('aria-labelledby')) drawing.setAttribute('aria-label', source.match(/^\s*accTitle:\s*(.+)$/m)?.[1] || '본문 다이어그램');
      figure.dataset.diagram = 'ready'; open.disabled = false;
      open.addEventListener('click', () => {
        const clone = drawing.cloneNode(true);
        // Keep SVG IDs unique while the original and enlarged view share a document.
        const ids = [clone, ...clone.querySelectorAll('[id]')].filter(el => el.id).map(el => el.id);
        let xml = new XMLSerializer().serializeToString(clone);
        const pattern = new RegExp(ids.sort((a, b) => b.length - a.length).map(id => id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|'), 'g');
        xml = xml.replace(pattern, id => 'expanded-' + id);
        expanded.innerHTML = xml;
        const large = expanded.firstElementChild;
        large.style.width = width + 'px'; large.style.minWidth = '0';
        zoom = 1; opener = open; dialog.showModal();
        expanded.scrollTo(0, 0);
        showStart(expanded);
      });
    } catch (error) {
      figure.dataset.diagram = 'error';
      label.textContent = '다이어그램을 표시하지 못했습니다. 아래 원본 코드를 확인해 주세요.';
      canvas.hidden = true; details.open = true;
      console.error('Diagram render failed', index, error);
    }
  }
})();
