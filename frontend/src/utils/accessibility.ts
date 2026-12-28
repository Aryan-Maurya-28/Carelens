/**
 * Synchronizes native :user-invalid styling with aria-invalid and aria-describedby,
 * and announces field validation errors through a single polite live region.
 */
export function attachAriaValidationSync(root: HTMLElement): () => void {
  const announcer = document.createElement('div');
  announcer.setAttribute('aria-live', 'polite');
  announcer.classList.add('visually-hidden');
  document.body.appendChild(announcer);

  let announceTimer: number | undefined;
  let announcedField: Element | null = null;
  const flagged = new WeakSet<Element>();
  const announced = new WeakSet<Element>();

  const supportsUserInvalid =
    typeof CSS !== 'undefined' && CSS.supports?.('selector(:user-invalid)');
  const dirtyState = new WeakMap<Element, { interacted: boolean; blurred: boolean }>();

  const linkError = (el: HTMLElement, shown: boolean) => {
    const errorId = el.dataset.error;
    if (!errorId) return;
    const ids = (el.getAttribute('aria-describedby') || '')
      .split(/\s+/)
      .filter((id) => id && id !== errorId);
    if (shown) ids.push(errorId);
    if (ids.length) el.setAttribute('aria-describedby', ids.join(' '));
    else el.removeAttribute('aria-describedby');
  };

  const announceError = (el: HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement) => {
    const errorId = el.dataset.error;
    if (!errorId) return;
    const errorEl = document.getElementById(errorId);
    if (!errorEl) return;
    const labelText = el.labels?.[0]?.textContent?.replace(/\s+/g, ' ').trim() || '';
    const errText = errorEl.textContent?.replace(/\s+/g, ' ').trim() || '';
    window.clearTimeout(announceTimer);
    announcer.textContent = '';
    announcedField = el;
    announceTimer = window.setTimeout(() => {
      announcer.textContent = labelText ? `${labelText}: ${errText}` : errText;
    }, 350);
  };

  const syncEl = (target: EventTarget | null, announce = false) => {
    if (!(target instanceof HTMLElement)) return;
    if (!target.matches('input, select, textarea')) return;
    const el = target as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;

    const isInvalid = supportsUserInvalid
      ? el.matches(':user-invalid')
      : (() => {
          const st = dirtyState.get(el);
          if (!st || !st.interacted || !st.blurred) return false;
          const bad = !el.validity.valid;
          el.classList.toggle('user-invalid-fallback', bad);
          return bad;
        })();

    if (isInvalid) {
      if (announce && !announced.has(el)) {
        announceError(el);
        announced.add(el);
      }
      el.setAttribute('aria-invalid', 'true');
      linkError(el, true);
      flagged.add(el);
    } else if (flagged.has(el) || el.getAttribute('aria-invalid') !== 'true') {
      el.setAttribute('aria-invalid', 'false');
      linkError(el, false);
      flagged.delete(el);
      announced.delete(el);
      if (announcedField === el) {
        window.clearTimeout(announceTimer);
        announcer.textContent = '';
      }
    }
  };

  root.querySelectorAll('input, select, textarea').forEach((el) => {
    el.setAttribute('aria-invalid', 'false');
  });

  const onBlur = (e: Event) => {
    const el = e.target as Element;
    if (!supportsUserInvalid && el) {
      const st = dirtyState.get(el) || { interacted: false, blurred: false };
      st.blurred = true;
      dirtyState.set(el, st);
    }
    syncEl(e.target, true);
  };

  const onInput = (e: Event) => {
    const el = e.target as Element;
    if (!supportsUserInvalid && el) {
      const st = dirtyState.get(el) || { interacted: false, blurred: false };
      st.interacted = true;
      dirtyState.set(el, st);
    }
    syncEl(e.target, false);
  };

  const onChange = (e: Event) => {
    const el = e.target as Element;
    if (!supportsUserInvalid && el) {
      const st = dirtyState.get(el) || { interacted: false, blurred: false };
      st.interacted = true;
      st.blurred = true;
      dirtyState.set(el, st);
    }
    syncEl(e.target, true);
  };

  const onInvalid = (e: Event) => {
    const el = e.target as Element;
    if (el) {
      dirtyState.set(el, { interacted: true, blurred: true });
      announced.add(el);
    }
    syncEl(e.target, false);
  };

  root.addEventListener('blur', onBlur, true);
  root.addEventListener('input', onInput);
  root.addEventListener('change', onChange, true);
  root.addEventListener('invalid', onInvalid, true);

  return () => {
    window.clearTimeout(announceTimer);
    announcer.remove();
    root.removeEventListener('blur', onBlur, true);
    root.removeEventListener('input', onInput);
    root.removeEventListener('change', onChange, true);
    root.removeEventListener('invalid', onInvalid, true);
  };
}

/**
 * Polyfill light-dismiss (click outside) for <dialog closedby="any"> where unsupported.
 */
export function wireDialogLightDismiss(dialog: HTMLDialogElement): () => void {
  if ('closedBy' in HTMLDialogElement.prototype) return () => {};
  const outside = (e: PointerEvent) => {
    const r = dialog.getBoundingClientRect();
    return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
  };
  let pressedOutside = false;
  const onDown = (e: PointerEvent) => {
    pressedOutside = outside(e);
  };
  const onUp = (e: PointerEvent) => {
    if (pressedOutside && outside(e)) dialog.close();
    pressedOutside = false;
  };
  dialog.addEventListener('pointerdown', onDown);
  dialog.addEventListener('pointerup', onUp);
  return () => {
    dialog.removeEventListener('pointerdown', onDown);
    dialog.removeEventListener('pointerup', onUp);
  };
}
