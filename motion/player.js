(() => {
  'use strict';

  let cloneSequence = 0;
  const stepOf = element => {
    const value = Number(element.dataset.msStep);
    return Number.isInteger(value) && value > 0 ? value : 0;
  };

  function effectStep(element) {
    const at = Number(element.dataset.msAt);
    return Math.max(stepOf(element), Number.isInteger(at) && at > 0 ? at : 0);
  }

  function copySlide(source) {
    const copy = source.cloneNode(true);
    copy.querySelectorAll('.no-print, [data-ms-exclude]').forEach(element => element.remove());
    const ids = new Map();
    const prefix = `ms-copy-${++cloneSequence}-`;
    const named = [...copy.querySelectorAll('[id]')];
    if (copy.id) named.unshift(copy);
    for (const element of named) {
      const id = element.id;
      ids.set(id, prefix + id);
      element.id = prefix + id;
    }
    if (!ids.size) return copy;

    for (const element of [copy, ...copy.querySelectorAll('*')]) {
      for (const { name, value } of [...element.attributes]) {
        if (name === 'id') continue;
        let updated = value.replace(/url\(#([^)]*)\)/g, (original, id) =>
          ids.has(id) ? `url(#${ids.get(id)})` : original);
        if (name === 'href' || name === 'xlink:href') {
          const id = updated.startsWith('#') && ids.get(updated.slice(1));
          if (id) updated = '#' + id;
        }
        if (/^(aria-labelledby|aria-describedby|aria-controls|aria-details|aria-owns|for|headers)$/.test(name)) {
          updated = updated.split(/\s+/).map(id => ids.get(id) ?? id).join(' ');
        }
        if (value !== updated) element.setAttribute(name, updated);
      }
    }
    return copy;
  }

  function mount(host, {
    slides, title = '発表モード', width, height, transition = 'S01', onClose,
    configure, onChange, onEdit, focus = false, demoTiming = false, manualSteps = false,
  }) {
    if (!slides.length || width <= 0 || height <= 0) return null;
    const root = document.createElement('div');
    root.className = 'ms-player';
    root.innerHTML = `
      <div class="ms-chrome">
        <h2 class="ms-heading"></h2>
        <select class="ms-jump" aria-label="ページへ移動"></select>
        <select class="ms-format" aria-label="スライド比率">
          <option value="a4">A4横</option>
          <option value="wide">16:9</option>
        </select>
        <select class="ms-font-size" aria-label="16:9表示の文字サイズ" hidden>
          <option value="tiny">文字サイズ：極小</option>
          <option value="small">文字サイズ：小</option>
          <option value="standard" selected>文字サイズ：標準</option>
          <option value="large">文字サイズ：大</option>
          <option value="huge">文字サイズ：特大</option>
        </select>
        <select class="ms-level" aria-label="表示速度">
          <option value="fast">表示速度：速い</option>
          <option value="standard" selected>表示速度：標準</option>
          <option value="slow">表示速度：遅い</option>
          <option value="off">演出：OFF</option>
        </select>
        <button type="button" class="ms-edit-toggle" aria-pressed="false" hidden>このページを調整</button>
        <button type="button" class="ms-replay">このページを再生</button>
        <button type="button" class="ms-menu-toggle" aria-pressed="false">メニューを隠す</button>
        <button type="button" class="ms-full">全画面</button>
        <button type="button" class="ms-close">発表を終了</button>
      </div>
      <div class="ms-stage" tabindex="-1" role="region" aria-label="スライド">
        <div class="ms-frame"><div class="ms-canvas"></div></div>
      </div>
      <nav class="ms-chrome" aria-label="発表ページの操作">
        <button type="button" class="ms-prev" aria-label="戻る">←</button>
        <p class="ms-caption" role="status" aria-live="polite" aria-atomic="true">
          <span class="ms-page-number"></span><span class="ms-fit-status"></span><span class="ms-step"></span>
        </p>
        <button type="button" class="ms-next" aria-label="進む">→</button>
      </nav>`;
    const restoreMenu = document.createElement('button');
    restoreMenu.type = 'button';
    restoreMenu.className = 'ms-restore-menu';
    restoreMenu.setAttribute('aria-label', '発表メニューを表示');
    restoreMenu.textContent = '☰ メニュー';
    root.append(restoreMenu);
    host.append(root);
    const find = selector => root.querySelector(selector);
    const stage = find('.ms-stage');
    const frame = find('.ms-frame');
    const canvas = find('.ms-canvas');
    const jump = find('.ms-jump');
    const format = find('.ms-format');
    const fontSize = find('.ms-font-size');
    const level = find('.ms-level');
    const full = find('.ms-full');
    const menuToggle = find('.ms-menu-toggle');
    const editToggle = find('.ms-edit-toggle');
    const close = find('.ms-close');
    const prevButton = find('.ms-prev');
    const nextButton = find('.ms-next');
    const pageNumber = find('.ms-page-number');
    const fitStatus = find('.ms-fit-status');
    const stepNumber = find('.ms-step');
    const fullscreenTarget = host instanceof HTMLDialogElement ? document.documentElement : root;
    const reduced = matchMedia('(prefers-reduced-motion: reduce)');
    const listeners = new AbortController();
    let adjusting = false;

    find('.ms-heading').textContent = title;
    close.hidden = !onClose;
    editToggle.hidden = typeof onEdit !== 'function';
    full.hidden = !fullscreenTarget.requestFullscreen || !document.fullscreenEnabled;
    canvas.style.width = `${width}px`;
    canvas.style.height = `${height}px`;
    slides.forEach(({ title }, index) => jump.add(new Option(`${index + 1}. ${title}`, index)));

    const sourceSlides = slides;
    const a4Width = slides[0].element.offsetWidth;

    function removeBlankPresentationRows(page) {
      for (const body of page.querySelectorAll('table.exec tbody')) {
        const rows = [...body.rows];
        rows.forEach((row, index) => {
          const hasMeaningfulText = [...row.cells].some((cell) => {
            const text = cell.textContent.trim();
            return text && !/^[—–−-]+$/.test(text);
          });
          if (hasMeaningfulText || row.querySelector('img, svg, canvas')) return;
          if ([...row.cells].some((cell) => cell.rowSpan > 1)) return;
          const coveredByEarlierRow = rows.slice(0, index).some((prior, priorIndex) =>
            [...prior.cells].some((cell) => cell.rowSpan > index - priorIndex),
          );
          if (!coveredByEarlierRow) row.remove();
        });
      }
    }

    function buildDeck(isWide, size) {
      return sourceSlides.map((source, sourceIndex) => {
        const page = source.element.cloneNode(true);
        page.style.width = `${isWide ? (height * 16) / 9 : a4Width}px`;
        if (isWide) {
          page.dataset.msFontSize = size === 'tiny' ? 'small' : size === 'huge' ? 'large' : size;
          const presetScale = size === 'tiny' ? '0.9' : size === 'huge' ? '1.1' : '1';
          page.style.setProperty('--ms-preset-size-scale', presetScale);
          removeBlankPresentationRows(page);
        } else delete page.dataset.msFontSize;
        return { ...source, element: page, sourceIndex, partIndex: 0 };
      });
    }

    function refreshDeck({ final = false } = {}) {
      const previous = slides[current];
      const sourceIndex = previous?.sourceIndex ?? Math.max(0, current);
      const partIndex = previous?.partIndex ?? 0;
      width = format.value === 'wide' ? (height * 16) / 9 : a4Width;
      const nextSlides = buildDeck(format.value === 'wide', fontSize.value);
      slides = nextSlides;
      jump.replaceChildren(...slides.map(({ title }, index) => new Option(`${index + 1}. ${title}`, index)));
      fontSize.hidden = format.value !== 'wide';
      canvas.style.width = `${width}px`;
      const index = Math.max(0, slides.findIndex(
        (slide) => slide.sourceIndex === sourceIndex && slide.partIndex === partIndex,
      ));
      current = -1;
      goTo(index, { animate: false, final });
    }

    let current = -1;
    let stepIndex = 0;
    let steps = [0];
    let gates = [];
    let effectTargets = [];
    let animations = [];
    let playbackRate = 1;
    let fullscreenOwned = false;
    let menusBeforeFullscreen = false;
    let destroyed = false;

    function setMenusHidden(hidden) {
      if (hidden && root.contains(document.activeElement)) stage.focus({ preventScroll: true });
      root.dataset.menus = hidden ? 'hidden' : 'visible';
      for (const bar of root.querySelectorAll('.ms-chrome')) {
        bar.inert = hidden;
        bar.setAttribute('aria-hidden', String(hidden));
      }
      menuToggle.textContent = hidden ? 'メニューを表示' : 'メニューを隠す';
      menuToggle.setAttribute('aria-pressed', String(hidden));
      fit();
    }

    function activeMotion() {
      return !reduced.matches && level.value !== 'off' && typeof canvas.animate === 'function';
    }

    function cancel() {
      animations.forEach(animation => animation.cancel());
      animations = [];
    }

    function fit() {
      const bounds = stage.getBoundingClientRect();
      const scale = Math.min(bounds.width / width, bounds.height / height);
      frame.style.width = `${width * scale}px`;
      frame.style.height = `${height * scale}px`;
      canvas.style.transform = `scale(${scale})`;
    }

    function pageFits(page) {
      const elements = [
        page,
        ...page.querySelectorAll('.page-header, .page-body, .page-footer, td, th'),
      ];
      return elements.every(
        (element) =>
          element.scrollHeight <= element.clientHeight + 2 &&
          element.scrollWidth <= element.clientWidth + 2,
      );
    }

    function prepareCompactLayout(page) {
      page.dataset.msCompact = 'true';
    }

    function fitPageContent(page) {
      if (!page.dataset.msFontSize) return 1;
      const minimum = 0.7;
      page.style.setProperty('--ms-text-scale', '1');
      if (pageFits(page)) {
        delete page.dataset.msCompact;
        delete page.dataset.msOverflow;
        return 1;
      }

      // First reclaim layout space. Only shrink type after the compact layout is applied.
      prepareCompactLayout(page);
      if (pageFits(page)) {
        delete page.dataset.msOverflow;
        return 1;
      }

      page.style.setProperty('--ms-text-scale', String(minimum));
      if (!pageFits(page)) {
        page.dataset.msOverflow = 'true';
        return minimum;
      }

      // Find the largest fitting size at 1% precision instead of stepping down by 4%.
      let low = minimum;
      let high = 1;
      for (let attempt = 0; attempt < 7; attempt++) {
        const candidate = Math.round(((low + high) / 2) * 100) / 100;
        if (candidate <= low || candidate >= high) break;
        page.style.setProperty('--ms-text-scale', String(candidate));
        if (pageFits(page)) low = candidate;
        else high = candidate;
      }
      page.style.setProperty('--ms-text-scale', String(low));
      delete page.dataset.msOverflow;
      return low;
    }

    function state() {
      return { slideIndex: current, stepIndex, stepCount: steps.length - 1,
        motionLevel: level.value, reducedMotion: reduced.matches, animated: activeMotion() };
    }

    function play(element, id, options) {
      for (const animation of MotionEffects.play(element, id,
        { level: level.value, demo: demoTiming, ...options })) {
        animation.updatePlaybackRate(playbackRate);
        animations.push(animation);
      }
    }

    function sharedRects() {
      const elements = canvas.querySelectorAll('[data-ms-shared]');
      return new Map([...elements].map(el => [el.dataset.msShared, el.getBoundingClientRect()]));
    }

    function playScene(id, direction, before) {
      if (id === 'S03') {
        const canvasScale = canvas.getBoundingClientRect().width / width;
        let matched = false;
        for (const element of canvas.querySelectorAll('[data-ms-shared]')) {
          const from = before?.get(element.dataset.msShared);
          const to = element.getBoundingClientRect();
          if (!from?.width || !from.height || !to.width || !to.height || !canvasScale) continue;
          const x = (from.left - to.left) / canvasScale;
          const y = (from.top - to.top) / canvasScale;
          const transform = `translate(${x}px,${y}px) scale(${from.width / to.width},${from.height / to.height})`;
          play(element, 'S03', { from: transform, direction });
          matched = true;
        }
        if (matched) return;
        id = 'S01';
      }
      play(canvas.firstElementChild, id, { direction });
    }

    function render(previous, { intro = false, direction = 0, scene, before, emphasisStep } = {}) {
      cancel();
      const cutoff = steps[stepIndex];
      const animated = activeMotion();
      const stepping = manualSteps || animated;
      for (const [node, wasInert] of gates) {
        const pending = stepping && stepOf(node) > cutoff;
        if (pending && node.contains(document.activeElement)) stage.focus({ preventScroll: true });
        node.toggleAttribute('data-ms-pending', pending);
        node.inert = wasInert || pending;
      }
      if (animated && direction) playScene(scene, direction, before);
      for (const [element, step] of effectTargets) {
        const id = element.dataset.msEffect;
        if (MotionEffects.emphasizes(id)) {
          element.toggleAttribute('data-ms-emphasized',
            !animated || (emphasisStep !== undefined ? step === emphasisStep : step <= cutoff));
        }
        if (animated && step <= cutoff && (intro || step > previous)) play(element, id);
      }
      jump.value = current;
      pageNumber.textContent = `${current + 1} / ${slides.length}`;
      if (!slides[current]?.element.dataset.msFontSize) fitStatus.textContent = '';
      stepNumber.textContent = stepping && steps.length > 1
        ? manualSteps
          ? `${stepIndex === 0 ? 'Enterで表示' : 'Enterで次へ'}（段階 ${stepIndex} / ${steps.length - 1}）`
          : `段階 ${stepIndex} / ${steps.length - 1}`
        : '';
      prevButton.setAttribute('aria-disabled', current === 0 && (!stepping || stepIndex === 0));
      nextButton.setAttribute('aria-disabled',
        current === slides.length - 1 && (!stepping || stepIndex === steps.length - 1));
      onChange?.(state());
    }

    function goTo(index, { final = false, direction = 0, animate = true, emphasisStep } = {}) {
      if (destroyed || !Number.isInteger(index) || index < 0 || index >= slides.length) return;
      cancel();
      const reverseShared = direction < 0 && slides[current]?.transition === 'S03';
      const scene = reverseShared ? 'S03' : slides[index].transition ?? transition;
      const before = direction && scene === 'S03' && activeMotion() ? sharedRects() : null;
      if (stage.contains(document.activeElement)) stage.focus({ preventScroll: true });
      const slide = copySlide(slides[index].element);
      slide.style.width = `${width}px`;
      configure?.(slide, index);
      if (adjusting) {
        slide.querySelectorAll('[data-appearance-key]').forEach((element) => {
          element.tabIndex = 0;
          element.setAttribute('aria-label', `${element.innerText.trim().slice(0, 80) || '項目'}：調整する`);
        });
      }
      canvas.replaceChildren(slide);
      const textScale = fitPageContent(slide);
      fitStatus.textContent = !slide.dataset.msFontSize
        ? ''
        : `${slide.dataset.msOverflow ? '要調整・スクロール' : '自動調整'} ${Math.round(textScale * 100)}%`;
      stage.setAttribute('aria-label', slides[index].title);
      current = index;
      gates = [...slide.querySelectorAll('[data-ms-step]')].filter(stepOf).map(node => [node, node.inert]);
      effectTargets = [...slide.querySelectorAll('[data-ms-effect]')].map(element => {
        let step = effectStep(element);
        for (let parent = element.parentElement; parent && parent !== slide; parent = parent.parentElement) {
          step = Math.max(step, stepOf(parent));
        }
        return [element, step];
      });
      steps = [0, ...[...new Set([...gates.map(([node]) => stepOf(node)), ...effectTargets.map(([, step]) => step)]
        .filter(Boolean))].sort((a, b) => a - b)];
      stepIndex = final ? steps.length - 1 : 0;
      fit();
      render(Infinity, { intro: animate && !final, direction, scene, before, emphasisStep });
    }

    function previewEffect(step, transitionOverride) {
      if (destroyed) return;
      goTo(current, { final: true, emphasisStep: step });
      if (!activeMotion()) return;
      if (transitionOverride?.startsWith('S') && MotionEffects.ids.includes(transitionOverride)) {
        playScene(transitionOverride, 1);
        return;
      }
      for (const [element, at] of effectTargets) {
        if (at === step) play(element, element.dataset.msEffect);
      }
    }

    function setPlaybackRate(rate) {
      if (!Number.isFinite(rate) || rate < .25 || rate > 2) return;
      playbackRate = rate;
      animations.forEach(animation => animation.updatePlaybackRate(rate));
    }

    function next() {
      if ((manualSteps || activeMotion()) && stepIndex < steps.length - 1) {
        const previous = steps[stepIndex++];
        render(previous);
      } else {
        goTo(current + 1, { direction: 1 });
      }
    }

    function previous() {
      if ((manualSteps || activeMotion()) && stepIndex > 0) {
        stepIndex--;
        render(Infinity);
      } else {
        goTo(current - 1, { final: true, direction: -1 });
      }
    }

    function setMotionLevel(value) {
      if (!Object.hasOwn(MotionEffects.levels, value)) return;
      level.value = value;
      render(Infinity);
    }

    function listen(target, event, handler) {
      target.addEventListener(event, handler, { signal: listeners.signal });
    }

    listen(prevButton, 'click', () => {
      prevButton.focus({ preventScroll: true });
      previous();
    });
    listen(nextButton, 'click', () => {
      nextButton.focus({ preventScroll: true });
      next();
    });
    listen(find('.ms-replay'), 'click', () => goTo(current));
    listen(menuToggle, 'click', () => setMenusHidden(root.dataset.menus !== 'hidden'));
    listen(restoreMenu, 'click', () => setMenusHidden(false));
    listen(jump, 'change', () => goTo(Number(jump.value)));
    listen(level, 'change', () => setMotionLevel(level.value));
    listen(reduced, 'change', () => render(Infinity));
    listen(close, 'click', () => onClose?.());
    listen(editToggle, 'click', () => {
      adjusting = !adjusting;
      root.toggleAttribute('data-ms-adjusting', adjusting);
      editToggle.setAttribute('aria-pressed', String(adjusting));
      editToggle.textContent = adjusting ? '調整を終了' : 'このページを調整';
      canvas.querySelectorAll('[data-appearance-key]').forEach((element) => {
        if (adjusting) {
          element.tabIndex = 0;
          element.setAttribute('aria-label', `${element.innerText.trim().slice(0, 80) || '項目'}：調整する`);
        } else {
          element.removeAttribute('tabindex');
          element.removeAttribute('aria-label');
        }
      });
    });
    const openTargetEditor = (target) => {
      onEdit(target, () => {
        refreshDeck({ final: true });
        stage.focus({ preventScroll: true });
      });
    };
    listen(canvas, 'click', (event) => {
      if (!adjusting || typeof onEdit !== 'function') return;
      const target = event.target.closest('[data-appearance-key]');
      if (!target || !canvas.contains(target)) return;
      event.preventDefault();
      event.stopPropagation();
      openTargetEditor(target);
    });
    listen(canvas, 'keydown', (event) => {
      if (!adjusting || !['Enter', ' '].includes(event.key)) return;
      const target = event.target.closest('[data-appearance-key]');
      if (!target || !canvas.contains(target)) return;
      event.preventDefault();
      event.stopPropagation();
      openTargetEditor(target);
    });
    listen(full, 'click', async () => {
      try {
        if (document.fullscreenElement === fullscreenTarget) await document.exitFullscreen();
        else {
          menusBeforeFullscreen = root.dataset.menus === 'hidden';
          await fullscreenTarget.requestFullscreen();
          fullscreenOwned = true;
          if (destroyed && document.fullscreenElement === fullscreenTarget) await document.exitFullscreen();
        }
      } catch {
        // Some mobile browsers and iframes expose the API but deny the request.
        full.textContent = '全画面を利用できません';
      }
    });
    listen(document, 'fullscreenchange', () => {
      const inFullscreen = document.fullscreenElement === fullscreenTarget;
      full.textContent = inFullscreen ? '全画面を終了' : '全画面';
      setMenusHidden(inFullscreen || (fullscreenOwned && menusBeforeFullscreen));
      fit();
    });
    let touchStart = null;
    listen(stage, 'pointerdown', event => {
      if (event.pointerType !== 'touch' || !event.isPrimary) return;
      touchStart = { id: event.pointerId, x: event.clientX, y: event.clientY };
    });
    listen(stage, 'pointerup', event => {
      if (!touchStart || event.pointerId !== touchStart.id) return;
      const deltaX = event.clientX - touchStart.x;
      const deltaY = event.clientY - touchStart.y;
      touchStart = null;
      if (Math.abs(deltaX) < 48 || Math.abs(deltaX) < Math.abs(deltaY) * 1.25) return;
      event.preventDefault();
      if (deltaX < 0) next();
      else previous();
    });
    listen(stage, 'pointercancel', () => { touchStart = null; });
    const scope = focus ? host : root;
    listen(scope, 'keydown', event => {
      if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey ||
          event.shiftKey || event.isComposing ||
          event.target.closest('input, select, textarea, [contenteditable]:not([contenteditable="false"])')) return;
      switch (event.key) {
        case ' ':
          if (event.target.closest('button, a')) return;
          next();
          break;
        case 'Enter':
          if (event.target.closest('button, a')) return;
          next();
          break;
        case 'm':
        case 'M':
          setMenusHidden(root.dataset.menus !== 'hidden');
          break;
        case 'ArrowRight':
        case 'PageDown':
          next();
          break;
        case 'ArrowLeft':
        case 'PageUp':
          previous();
          break;
        case 'Home':
          goTo(0, { animate: false });
          break;
        case 'End':
          goTo(slides.length - 1, { final: true });
          break;
        default:
          return;
      }
      event.preventDefault();
    });

    const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(fit) : null;
    observer?.observe(stage);
    if (!observer) listen(window, 'resize', fit);
    format.addEventListener('change', refreshDeck, { signal: listeners.signal });
    fontSize.addEventListener('change', refreshDeck, { signal: listeners.signal });
    goTo(0);
    if (focus) nextButton.focus({ preventScroll: true });

    function destroy() {
      destroyed = true;
      cancel();
      listeners.abort();
      observer?.disconnect();
      if (fullscreenOwned && document.fullscreenElement === fullscreenTarget) {
        document.exitFullscreen().catch(() => {});
      }
      root.remove();
    }

    return Object.freeze({ next, previous, goTo, state, setMotionLevel, setPlaybackRate, previewEffect, destroy });
  }

  window.MotionSlides = Object.freeze({ mount });
})();

