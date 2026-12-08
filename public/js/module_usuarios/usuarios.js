import { appState } from '../appState.js';
import { clearAuthContext } from '../auth.js';
import { clearErrors, closeOverlay, formatDate, http, openOverlay, setError, showToast } from '../utils.js';
import { createInventoryModal } from '../components/inventoryModal.js';
import { createPagination } from '../components/dataTable.js';

// Etiquetas, módulos y reglas de los permisos llegan del backend (/api/usuarios/catalogos), que
// los toma del catálogo central public/js/shared/permisosCatalogo.js: aquí no hay otra lista.

export async function init() {
  const root = document.getElementById('usersAdmin');
  if (!root || appState.auth.user?.rol !== 'administrador') return;

  const deactivationModal = createInventoryModal(root);
  const editor = document.getElementById('userEditorModal');
  const passwordModal = document.getElementById('userPasswordModal');
  const editorForm = document.getElementById('userEditorForm');
  const passwordForm = document.getElementById('userPasswordForm');
  const editorMessage = document.getElementById('userEditorMessage');
  const passwordMessage = document.getElementById('userPasswordMessage');
  const roleSelect = document.getElementById('userRoleSelect');
  const roleHint = document.getElementById('userRoleHint');
  const permissionsModal = document.getElementById('userPermissionsModal');
  const permissionsForm = document.getElementById('userPermissionsForm');
  const permissionsPanel = document.getElementById('userPermissionsPanel');
  const permissionsSummary = document.getElementById('userPermissionsSummary');
  const permissionsNotice = document.getElementById('userPermissionsNotice');
  const permissionsMessage = document.getElementById('userPermissionsMessage');
  const permissionsSave = document.getElementById('userPermissionsSave');
  const listBody = document.getElementById('usersTableBody');
  const listStatus = document.getElementById('usersTableStatus');
  let usersShown = [];
  let usersKey = '';
  const pagination = createPagination(document.getElementById('usersPagination'), {
    unit: ['usuario', 'usuarios'],
    label: 'Paginación de usuarios',
    onChange: () => renderUsers(usersShown, usersKey),
  });
  const createPasswordFields = document.getElementById('userCreatePasswordFields');
  const roleFilter = document.getElementById('usersRoleFilter');
  const search = document.getElementById('usersSearch');
  const statusFilter = document.getElementById('usersStatusFilter');
  const editorSave = document.getElementById('userEditorSave');
  const passwordSave = document.getElementById('userPasswordSave');

  let catalogs;
  let editingUser = null;
  let permissionsUser = null;
  let permissionsDetails = null;
  let permissionDraft = new Set();
  let permissionsSaving = false;
  let passwordUser = null;
  let searchTimer;
  let loading = false;
  let usersById = new Map();

  function closeModal(modal) {
    closeOverlay(modal.id);
    modal.hidden = true;
  }

  function openModal(modal) {
    modal.hidden = false;
    openOverlay(modal.id);
  }

  function showMessage(element, message) {
    element.textContent = message;
    element.hidden = !message;
  }

  function clearFieldError(input) {
    if (!input?.id) return;
    clearErrors([input.id]);
    const error = document.getElementById(`err-${input.id}`);
    if (error) error.hidden = true;
  }

  function clearFormValidation(form) {
    const fields = [...form.querySelectorAll('input[id], select[id]')];
    fields.forEach(clearFieldError);
  }

  function markFieldError(input, message) {
    setError(input.id, `err-${input.id}`, message);
    const error = document.getElementById(`err-${input.id}`);
    if (error) error.hidden = false;
    return input;
  }

  function validateForm(form, { requirePasswords = false } = {}) {
    clearFormValidation(form);
    let firstInvalid = null;
    const invalidate = (input, message) => {
      firstInvalid ||= markFieldError(input, message);
    };

    form.querySelectorAll('[required]').forEach((input) => {
      if (input.closest('[hidden]')) return;
      const empty = input.type === 'password' ? input.value.length === 0 : !input.value.trim();
      if (empty) {
        const label = input.closest('label')?.childNodes[0]?.textContent?.trim() || 'Este campo';
        invalidate(input, `${label} es obligatorio.`);
      }
    });

    const email = form.elements.correo;
    if (email?.value && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.value.trim())) {
      invalidate(email, 'Ingresa un correo válido.');
    }

    const documentType = form.elements.tipo_documento;
    const documentNumber = form.elements.numero_documento;
    if (documentType?.value && documentNumber?.value) {
      const number = documentNumber.value.trim();
      const valid = documentType.value === 'DNI' ? /^\d{8}$/.test(number)
        : documentType.value === 'CE' && /^\d{9}$/.test(number);
      if (!valid) invalidate(documentNumber, documentType.value === 'DNI'
        ? 'El DNI debe tener exactamente 8 dígitos.'
        : 'El carné de extranjería debe tener 9 dígitos.');
    }

    if (requirePasswords) {
      const password = form.elements.password;
      const confirmation = form.elements.confirmacion;
      if (password.value) {
        const bytes = new TextEncoder().encode(password.value).length;
        if (bytes < 12 || bytes > 72) {
          invalidate(password, 'La contraseña debe tener entre 12 y 72 bytes UTF-8.');
        }
      }
      if (password.value && confirmation.value && password.value !== confirmation.value) {
        invalidate(confirmation, 'La confirmación no coincide con la contraseña.');
      }
    }

    firstInvalid?.focus();
    return !firstInvalid;
  }

  function roleFor(id) {
    return catalogs?.roles.find((role) => role.id_rol === Number(id));
  }

  const moduleName = (code) => catalogs?.modulos.find((module) => module.codigo === code)?.nombre || code;

  function roleDescription(role) {
    if (!role) return '';
    return role.permisosIndividuales
      ? `${role.nombre}: puede consultar y buscar; empieza sin acciones de escritura. Habilítalas después desde «Permisos».`
      : `${role.nombre}: solo puede consultar, buscar y filtrar. No registra, edita ni confirma nada.`;
  }

  function updateRoleHint() {
    roleHint.textContent = roleDescription(roleFor(roleSelect.value));
  }

  function fillFilters() {
    for (const role of catalogs.rolesFiltro) {
      const option = document.createElement('option');
      option.value = String(role.id_rol);
      option.textContent = role.nombre;
      roleFilter.append(option);
    }
    for (const role of catalogs.roles) {
      const option = document.createElement('option');
      option.value = String(role.id_rol);
      option.textContent = role.predeterminado ? `${role.nombre} (predeterminado)` : role.nombre;
      roleSelect.append(option);
    }
  }

  // ── Panel de permisos ────────────────────────────────────────────────────────────────────────
  // Lectura: la da el rol (no se edita por usuario). Acciones: casillas solo para un Operador de
  // confianza y solo las asignables. Los permisos de administración (usuarios, auditoría) solo se
  // muestran en cuentas Administrador.
  const canEdit = () => Boolean(permissionsDetails?.permisosIndividuales);

  function isEnabled(permission) {
    if (permission.asignable && canEdit()) return permissionDraft.has(permission.codigo);
    return permission.efectivo;
  }

  function stateBadge(enabled, text) {
    const badge = document.createElement('span');
    badge.className = `users-permission-state ${enabled ? 'is-on' : 'is-off'}`;
    badge.textContent = text ?? (enabled ? 'Permitido' : 'No permitido');
    return badge;
  }

  function permissionRow(permission) {
    const row = document.createElement('div');
    row.className = 'users-permission-row';
    const info = document.createElement('div');
    const title = document.createElement('span');
    title.className = 'users-permission-title';
    title.textContent = permission.etiqueta;
    const description = document.createElement('span');
    description.className = 'users-permission-result';
    description.textContent = permission.descripcion;
    info.append(title, description);
    let control;
    if (permission.tipo === 'escritura' && permission.asignable && canEdit()) {
      control = document.createElement('label');
      control.className = 'users-permission-toggle';
      const checkbox = document.createElement('input');
      checkbox.type = 'checkbox';
      checkbox.dataset.permissionCode = permission.codigo;
      checkbox.checked = permissionDraft.has(permission.codigo);
      checkbox.disabled = permissionsSaving;
      checkbox.setAttribute('aria-label', `Habilitar: ${permission.etiqueta}`);
      control.append(checkbox, document.createTextNode(' Habilitado'));
    } else {
      const origin = permission.origen === 'rol' ? 'Por rol' : permission.origen === 'administrador' ? 'Administrador' : null;
      control = stateBadge(isEnabled(permission), permission.efectivo && origin ? `Permitido · ${origin}` : undefined);
    }
    row.append(info, control);
    return row;
  }

  function renderPermissionsPanel() {
    permissionsPanel.replaceChildren();
    const administrator = permissionsDetails.user.rol_codigo === 'administrador';
    const visible = permissionsDetails.permisos.filter((permission) => administrator || !permission.soloAdministrador);
    for (const module of catalogs.modulos) {
      const permissions = visible.filter((permission) => permission.modulo === module.codigo);
      if (!permissions.length) continue;
      const group = document.createElement('section');
      group.className = 'users-permission-module';
      group.dataset.permissionModule = module.codigo;
      const heading = document.createElement('h4');
      heading.textContent = moduleName(module.codigo);
      group.append(heading);
      for (const [type, label] of [['lectura', 'Consulta'], ['escritura', 'Acciones']]) {
        const items = permissions.filter((permission) => permission.tipo === type);
        if (!items.length) continue;
        const subheading = document.createElement('p');
        subheading.className = 'users-permission-kind';
        subheading.textContent = label;
        group.append(subheading, ...items.map(permissionRow));
      }
      permissionsPanel.append(group);
    }
    renderPermissionsSummary();
  }

  function renderPermissionsSummary() {
    const administrator = permissionsDetails.user.rol_codigo === 'administrador';
    if (administrator) {
      permissionsSummary.textContent = 'Acceso completo a todos los módulos, incluida la administración de usuarios y la auditoría.';
      return;
    }
    const actions = permissionsDetails.permisos.filter((permission) => permission.tipo === 'escritura' && isEnabled(permission));
    const reads = permissionsDetails.permisos.filter((permission) => permission.tipo === 'lectura' && permission.efectivo).length;
    permissionsSummary.textContent = actions.length
      ? `Puede consultar ${reads} secciones y realizar ${actions.length === 1 ? 'esta acción' : `estas ${actions.length} acciones`}: ${actions.map((permission) => permission.etiqueta).join(', ')}.`
      : `Puede consultar ${reads} secciones. No puede registrar, editar ni confirmar nada.`;
  }

  async function openPermissions(user) {
    try {
      const details = await http(`/api/usuarios/${user.id_usuario}`);
      permissionsUser = details.user;
      permissionsDetails = details;
      permissionDraft = new Set(details.permisos
        .filter((permission) => permission.asignable && permission.efectivo)
        .map((permission) => permission.codigo));
      permissionsSaving = false;
      permissionsMessage.hidden = true;
      document.getElementById('userPermissionsTitle').textContent = `Permisos · ${details.user.username}`;
      document.getElementById('userPermissionsRole').textContent = `Rol: ${details.user.rol_nombre}`;
      const administrator = details.user.rol_codigo === 'administrador';
      const self = details.user.id_usuario === appState.auth.user?.id_usuario;
      permissionsNotice.textContent = administrator
        ? 'El Administrador tiene todos los permisos y no admite configuración individual.'
        : details.permisosIndividuales
          ? (self ? 'No puedes cambiar tus propios permisos.'
            : 'La consulta la da el rol. Marca solo las acciones que esta persona debe realizar; lo que no marques queda retirado.')
          : 'El rol Consulta es de solo lectura. Para habilitar acciones, edita el usuario y cambia su rol a Operador de confianza.';
      permissionsSave.hidden = administrator || !details.permisosIndividuales || self;
      renderPermissionsPanel();
      openModal(permissionsModal);
    } catch (error) {
      showToast(error.message || 'No se pudieron cargar los permisos del usuario.', 'error');
    }
  }

  async function savePermissions(event) {
    event.preventDefault();
    if (!canEdit() || permissionsSaving) return;
    permissionsSaving = true;
    permissionsSave.disabled = true;
    permissionsSave.textContent = 'Guardando…';
    permissionsMessage.hidden = true;
    permissionsPanel.querySelectorAll('[data-permission-code]').forEach((input) => { input.disabled = true; });
    try {
      const result = await http(`/api/usuarios/${permissionsUser.id_usuario}/permisos`, 'PUT', { permisos: [...permissionDraft].sort() });
      closeModal(permissionsModal);
      showToast(result?.sin_cambios ? 'No había cambios que guardar.' : 'Permisos actualizados.', 'success');
    } catch (error) {
      showMessage(permissionsMessage, error.message || 'No se pudieron guardar los permisos.');
    } finally {
      permissionsSaving = false;
      permissionsSave.disabled = false;
      permissionsSave.textContent = 'Guardar permisos';
      permissionsPanel.querySelectorAll('[data-permission-code]').forEach((input) => { input.disabled = false; });
    }
  }

  function createAction(label, action, user, { icon, className, disabled = false } = {}) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = `btn-action ${className}`;
    button.dataset.userAction = action;
    button.dataset.userId = String(user.id_usuario);
    button.disabled = disabled;
    button.title = label;
    button.setAttribute('aria-label', label);
    const glyph = document.createElement('i');
    glyph.className = icon;
    glyph.setAttribute('aria-hidden', 'true');
    button.append(glyph);
    return button;
  }

  // `key` identifica la búsqueda y los filtros: si cambian, la paginación vuelve a la página 1.
  function renderUsers(users, key = usersKey) {
    usersShown = users;
    usersKey = key;
    usersById = new Map(users.map((user) => [user.id_usuario, user]));
    listBody.replaceChildren();
    const pageUsers = pagination.paginate(users, key);
    if (!users.length) {
      const row = document.createElement('tr');
      const cell = document.createElement('td');
      cell.colSpan = 7;
      cell.className = 'empty-state';
      cell.textContent = 'No hay usuarios que coincidan con los filtros.';
      row.append(cell);
      listBody.append(row);
      return;
    }

    for (const user of pageUsers) {
      const row = document.createElement('tr');
      const name = document.createElement('td');
      const fullName = document.createElement('span');
      fullName.className = 'cell-primary';
      fullName.textContent = `${user.nombres} ${user.apellidos}`;
      const email = document.createElement('small');
      email.className = 'cell-secondary';
      email.textContent = user.correo || '';
      name.append(fullName, email);
      const username = document.createElement('td');
      username.textContent = user.username;
      const documentCell = document.createElement('td');
      documentCell.textContent = [user.tipo_documento, user.numero_documento].filter(Boolean).join(' · ') || '—';
      const role = document.createElement('td');
      role.textContent = user.rol_nombre;
      const status = document.createElement('td');
      const badge = document.createElement('span');
      badge.className = `badge ${user.estado === 1 ? 'badge-success' : 'badge-danger'}`;
      badge.textContent = user.estado === 1 ? 'Activo' : 'Inactivo';
      status.append(badge);
      const created = document.createElement('td');
      created.textContent = formatDate(user.creado_en) || '—';
      const actions = document.createElement('td');
      const actionWrap = document.createElement('div');
      actionWrap.className = 'users-row-actions';
      if (user.rol_codigo !== 'administrador') {
        actionWrap.append(createAction('Editar usuario', 'edit', user, {
          icon: 'bi bi-pencil-square', className: 'btn-action-edit',
        }));
      }
      actionWrap.append(createAction('Permisos', 'permissions', user, {
        icon: 'bi bi-shield-lock', className: 'btn-action-view',
      }));
      actionWrap.append(createAction('Cambiar contraseña', 'password', user, {
        icon: 'bi bi-key-fill', className: 'btn-action-view',
      }));
      const isCurrentUser = user.id_usuario === appState.auth.user?.id_usuario;
      const active = user.estado === 1;
      actionWrap.append(createAction(active ? 'Desactivar usuario' : 'Activar usuario', 'status', user, {
        icon: active ? 'bi bi-toggle-on' : 'bi bi-toggle-off',
        className: active ? 'inventory-state-off' : 'inventory-state-on',
        disabled: isCurrentUser,
      }));
      actions.append(actionWrap);
      row.append(name, username, documentCell, role, status, created, actions);
      listBody.append(row);
    }
  }

  async function loadUsers() {
    if (loading) return;
    loading = true;
    listStatus.textContent = 'Cargando usuarios…';
    const params = new URLSearchParams();
    if (search.value.trim()) params.set('q', search.value.trim());
    if (roleFilter.value !== 'todos') params.set('rol', roleFilter.value);
    if (statusFilter.value !== 'todos') params.set('estado', statusFilter.value);
    try {
      const users = await http(`/api/usuarios?${params.toString()}`);
      renderUsers(users, params.toString());
      listStatus.textContent = users.length === 1 ? '1 usuario' : `${users.length} usuarios`;
    } catch (error) {
      listBody.replaceChildren();
      pagination.setUnavailable('No disponible');
      listStatus.textContent = error.message || 'No se pudo cargar la lista de usuarios.';
    } finally {
      loading = false;
    }
  }

  function fillForm(user = null, details = null) {
    editingUser = user;
    editorForm.reset();
    clearFormValidation(editorForm);
    editorMessage.hidden = true;
    createPasswordFields.hidden = Boolean(user);
    editorForm.elements.password.required = !user;
    editorForm.elements.confirmacion.required = !user;
    document.getElementById('userEditorTitle').textContent = user ? 'Editar usuario' : 'Crear usuario';
    editorSave.textContent = user ? 'Guardar cambios' : 'Crear usuario';
    document.getElementById('userEditorSubtitle').textContent = user
      ? 'Datos personales y de acceso. Si cambias el rol, se retiran sus permisos individuales.'
      : 'La cuenta se crea como Consulta (solo lectura) salvo que elijas Operador de confianza.';

    if (user) {
      for (const field of ['nombres', 'apellidos', 'tipo_documento', 'numero_documento', 'telefono', 'correo', 'username']) {
        editorForm.elements[field].value = user[field] ?? '';
      }
      if (!['DNI', 'CE'].includes(editorForm.elements.tipo_documento.value)) {
        const legacyType = editorForm.elements.tipo_documento.value.toLocaleLowerCase('es-PE');
        editorForm.elements.tipo_documento.value = legacyType.includes('extranj') ? 'CE' : '';
      }
      roleSelect.value = String(user.id_rol);
    } else {
      const predeterminado = catalogs.roles.find((role) => role.predeterminado) ?? catalogs.roles[0];
      roleSelect.value = String(predeterminado?.id_rol ?? '');
    }
    updateRoleHint();
  }

  async function openEditor(userId = null) {
    if (userId === null) {
      fillForm();
      openModal(editor);
      return;
    }
    try {
      const details = await http(`/api/usuarios/${userId}`);
      if (details.user.rol_codigo === 'administrador') {
        showToast('La cuenta Administrador está protegida.', 'warning');
        return;
      }
      fillForm(details.user);
      openModal(editor);
    } catch (error) {
      showToast(error.message || 'No se pudieron cargar los datos del usuario.', 'error');
    }
  }

  async function saveUser(event) {
    event.preventDefault();
    if (!validateForm(editorForm, { requirePasswords: !editingUser })) return;
    const formData = new FormData(editorForm);
    const body = Object.fromEntries(formData.entries());
    body.id_rol = Number(body.id_rol);
    if (editingUser && editingUser.id_rol !== body.id_rol
      && !window.confirm(`Al cambiar el rol de ${editingUser.username} se retirarán sus permisos individuales. ¿Continuar?`)) return;
    delete body.confirmacion;
    if (editingUser) delete body.password;

    editorSave.disabled = true;
    editorSave.textContent = 'Guardando…';
    try {
      if (editingUser) await http(`/api/usuarios/${editingUser.id_usuario}`, 'PUT', body);
      else await http('/api/usuarios', 'POST', body);
      closeModal(editor);
      showToast(editingUser ? 'Usuario actualizado.' : 'Usuario creado.', 'success');
      await loadUsers();
    } catch (error) {
      showMessage(editorMessage, error.message || 'No se pudo guardar el usuario.');
    } finally {
      editorSave.disabled = false;
      editorSave.textContent = editingUser ? 'Guardar cambios' : 'Crear usuario';
    }
  }

  async function persistStatus(user, nextStatus, button = null, errorMessage = null) {
    if (button) button.disabled = true;
    try {
      await http(`/api/usuarios/${user.id_usuario}/estado`, 'PATCH', { estado: nextStatus });
      if (nextStatus === 0) deactivationModal.close();
      showToast(nextStatus === 1 ? 'Cuenta activada.' : 'Cuenta desactivada y sesiones revocadas.', 'success');
      await loadUsers();
    } catch (error) {
      if (errorMessage) {
        errorMessage.textContent = error.message || (nextStatus === 1 ? 'No se pudo activar la cuenta.' : 'No se pudo desactivar la cuenta.');
        errorMessage.hidden = false;
      }
      showToast(error.message || 'No se pudo cambiar el estado de la cuenta.', 'error');
    } finally {
      if (button?.isConnected) button.disabled = false;
    }
  }

  function confirmUserDeactivation(user) {
    const content = document.createElement('div');
    const message = document.createElement('p');
    message.className = 'category-confirm-message';
    message.append(document.createTextNode('Se desactivará la cuenta de '));
    const name = document.createElement('strong');
    name.textContent = `${user.nombres} ${user.apellidos}`;
    message.append(name, document.createTextNode(' y se revocarán sus sesiones activas.'));
    const errorMessage = document.createElement('p');
    errorMessage.className = 'field-error';
    errorMessage.setAttribute('role', 'alert');
    errorMessage.hidden = true;
    content.append(message, errorMessage);

    const deactivate = deactivationModal.createButton('Desactivar', 'btn-danger-action', () => {
      void persistStatus(user, 0, deactivate, errorMessage);
    });
    deactivate.dataset.requiresPermission = 'usuarios.desactivar';
    deactivationModal.open('Confirmar desactivación', 'La cuenta quedará inactiva y sus sesiones serán revocadas.', content, [
      deactivationModal.createButton('Cancelar', 'btn-cancel', () => deactivationModal.close()),
      deactivate,
    ]);
  }

  async function changeStatus(user) {
    const nextStatus = user.estado === 1 ? 0 : 1;
    if (nextStatus === 0) {
      confirmUserDeactivation(user);
      return;
    }
    await persistStatus(user, nextStatus);
  }

  function openPasswordEditor(user) {
    passwordUser = user;
    passwordForm.reset();
    clearFormValidation(passwordForm);
    passwordMessage.hidden = true;
    document.getElementById('userPasswordTitle').textContent = `Cambiar contraseña · ${user.username}`;
    openModal(passwordModal);
  }

  async function savePassword(event) {
    event.preventDefault();
    if (!validateForm(passwordForm, { requirePasswords: true })) return;
    const password = passwordForm.elements.password.value;
    const confirmation = passwordForm.elements.confirmacion.value;
    if (!window.confirm(`Se cerrarán las sesiones activas de ${passwordUser.username}. ¿Continuar?`)) return;
    passwordSave.disabled = true;
    try {
      await http(`/api/usuarios/${passwordUser.id_usuario}/contrasena`, 'PATCH', {
        password, confirmacion: confirmation,
      });
      const currentUserChanged = passwordUser.id_usuario === appState.auth.user?.id_usuario;
      closeModal(passwordModal);
      showToast('Contraseña actualizada; sus sesiones activas fueron revocadas.', 'success');
      if (currentUserChanged) {
        clearAuthContext();
        window.location.hash = '#/login';
      }
    } catch (error) {
      showMessage(passwordMessage, error.message || 'No se pudo cambiar la contraseña.');
    } finally {
      passwordSave.disabled = false;
    }
  }

  listBody.addEventListener('click', async (event) => {
    const button = event.target.closest('[data-user-action]');
    if (!button) return;
    const user = usersById.get(Number(button.dataset.userId));
    if (!user) return;
    if (button.dataset.userAction === 'edit') await openEditor(user.id_usuario);
    else if (button.dataset.userAction === 'status') await changeStatus(user);
    else if (button.dataset.userAction === 'password') openPasswordEditor(user);
    else if (button.dataset.userAction === 'permissions') await openPermissions(user);
  });

  document.getElementById('userCreateButton').addEventListener('click', () => void openEditor());
  document.getElementById('userEditorClose').addEventListener('click', () => closeModal(editor));
  document.getElementById('userEditorCancel').addEventListener('click', () => closeModal(editor));
  document.getElementById('userPasswordClose').addEventListener('click', () => closeModal(passwordModal));
  document.getElementById('userPasswordCancel').addEventListener('click', () => closeModal(passwordModal));
  document.getElementById('userPermissionsClose').addEventListener('click', () => closeModal(permissionsModal));
  document.getElementById('userPermissionsCancel').addEventListener('click', () => closeModal(permissionsModal));
  permissionsModal.addEventListener('click', (event) => { if (event.target === permissionsModal) closeModal(permissionsModal); });
  permissionsForm.addEventListener('submit', savePermissions);
  permissionsPanel.addEventListener('change', (event) => {
    const checkbox = event.target.closest('[data-permission-code]');
    if (!checkbox || !canEdit()) return;
    if (checkbox.checked) permissionDraft.add(checkbox.dataset.permissionCode);
    else permissionDraft.delete(checkbox.dataset.permissionCode);
    renderPermissionsSummary();
  });
  editor.addEventListener('click', (event) => { if (event.target === editor) closeModal(editor); });
  passwordModal.addEventListener('click', (event) => { if (event.target === passwordModal) closeModal(passwordModal); });
  editorForm.addEventListener('submit', saveUser);
  passwordForm.addEventListener('submit', savePassword);
  for (const form of [editorForm, passwordForm]) {
    form.addEventListener('input', (event) => clearFieldError(event.target));
    form.addEventListener('change', (event) => clearFieldError(event.target));
  }
  editorForm.elements.tipo_documento.addEventListener('change', () => {
    clearFieldError(editorForm.elements.tipo_documento);
    clearFieldError(editorForm.elements.numero_documento);
    const number = editorForm.elements.numero_documento.value.trim();
    if (!number) return;
    const type = editorForm.elements.tipo_documento.value;
    const valid = type === 'DNI' ? /^\d{8}$/.test(number) : type === 'CE' && /^\d{9}$/.test(number);
    if (!valid) markFieldError(editorForm.elements.numero_documento, type === 'DNI'
      ? 'El DNI debe tener exactamente 8 dígitos.'
      : 'El carné de extranjería debe tener 9 dígitos.');
  });
  roleSelect.addEventListener('change', updateRoleHint);
  roleFilter.addEventListener('change', () => void loadUsers());
  statusFilter.addEventListener('change', () => void loadUsers());
  search.addEventListener('input', () => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => void loadUsers(), 250);
  });

  try {
    catalogs = await http('/api/usuarios/catalogos');
    fillFilters();
    await loadUsers();
  } catch (error) {
    listStatus.textContent = error.message || 'No se pudo cargar el módulo de usuarios.';
    showToast(error.message || 'No se pudo iniciar la administración de usuarios.', 'error');
  }
}
