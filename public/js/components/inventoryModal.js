import { closeOverlay, openOverlay } from '../utils.js';

function ensureInventoryModal(root) {
  let overlay = root.querySelector('#inventoryModal');
  if (overlay) return overlay;

  overlay = document.createElement('div');
  overlay.className = 'modal-overlay';
  overlay.id = 'inventoryModal';
  overlay.setAttribute('aria-hidden', 'true');
  overlay.innerHTML = `
    <div class="modal-panel" aria-labelledby="inventoryModalTitle" aria-describedby="inventoryModalSubtitle">
      <div class="modal-header-custom">
        <div><h2 class="modal-title-custom" id="inventoryModalTitle"></h2><p class="modal-subtitle" id="inventoryModalSubtitle"></p></div>
        <button class="btn-modal-close" id="inventoryModalClose" type="button" aria-label="Cerrar ventana"><i class="bi bi-x-lg" aria-hidden="true"></i></button>
      </div>
      <div class="modal-body-custom" id="inventoryModalBody"></div>
      <div class="modal-footer-custom" id="inventoryModalFooter"></div>
    </div>`;
  root.append(overlay);
  return overlay;
}

export function createInventoryModal(root) {
  const overlay = ensureInventoryModal(root);
  const title = root.querySelector('#inventoryModalTitle');
  const subtitle = root.querySelector('#inventoryModalSubtitle');
  const body = root.querySelector('#inventoryModalBody');
  const footer = root.querySelector('#inventoryModalFooter');
  let pendingConfirm = null;

  // Una confirmación pendiente se resuelve una sola vez: true al aceptar, false en cualquier otro cierre.
  function settleConfirm(value) {
    const resolve = pendingConfirm;
    pendingConfirm = null;
    resolve?.(value);
  }
  // Cubre también el cierre con Escape que hace el router mediante closeOverlay.
  new MutationObserver(() => { if (!overlay.classList.contains('open')) settleConfirm(false); })
    .observe(overlay, { attributes: true, attributeFilter: ['class'] });

  function close() {
    closeOverlay('inventoryModal');
  }

  function open(modalTitle, modalSubtitle, modalBody, modalFooter) {
    settleConfirm(false);
    title.textContent = modalTitle;
    subtitle.textContent = modalSubtitle;
    body.replaceChildren(modalBody);
    footer.replaceChildren(...modalFooter);
    openOverlay('inventoryModal');
  }

  function createButton(label, className, onClick) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = className;
    button.textContent = label;
    button.addEventListener('click', onClick);
    return button;
  }

  root.querySelector('#inventoryModalClose').addEventListener('click', close);
  overlay.addEventListener('click', (event) => {
    if (event.target === overlay) close();
  });

  return {
    close,
    open,
    createButton,
    // Reemplazo accesible de window.confirm con el mismo modal y botones de la aplicación.
    confirm({ title: confirmTitle, subtitle: confirmSubtitle = '', message, confirmLabel = 'Confirmar',
      cancelLabel = 'Cancelar', confirmClassName = 'btn-primary-action' }) {
      const content = document.createElement('p');
      content.className = 'category-confirm-message';
      content.textContent = message;
      const cancel = createButton(cancelLabel, 'btn-cancel', close);
      const accept = createButton(confirmLabel, confirmClassName, () => { settleConfirm(true); close(); });
      open(confirmTitle, confirmSubtitle, content, [cancel, accept]);
      return new Promise((resolve) => { pendingConfirm = resolve; });
    },
  };
}
