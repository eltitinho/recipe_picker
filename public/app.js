// --- API (redirige vers l'écran de connexion sur 401) ---

async function request(method, path, body) {
  const options = { method };
  if (body !== undefined) {
    options.headers = { 'Content-Type': 'application/json' };
    options.body = JSON.stringify(body);
  }
  const res = await fetch(path, options);
  if (res.status === 401 && !path.startsWith('/api/auth/')) {
    showAuth();
    throw new Error('Non connecté');
  }
  if (res.status === 204) return null;
  const data = await res.json();
  if (!res.ok) throw new Error(data.error);
  return data;
}

const api = {
  get: (path) => request('GET', path),
  post: (path, body) => request('POST', path, body),
  put: (path, body) => request('PUT', path, body),
  patch: (path, body) => request('PATCH', path, body),
  delete: (path) => request('DELETE', path),
};

function el(tag, text) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  return node;
}

// --- État global ---

let stepCatalog = { actions: [], utensils: [] };
let allIngredients = [];
let myRecipes = { created: [], saved: [], savedIds: [] };

// Sélection du formulaire de recette : Map(id -> { name, quantity, unit })
// Vit en dehors du DOM pour survivre au filtrage/recherche.
const recipeSelection = new Map();

// Caverne de mamie baba : ids d'ingrédients dispos, persistés côté serveur.
let pantryIds = new Set();
// État persisté de l'onglet courses (sélection + liste générée).
let shoppingStore = { selection: [], items: [] };

function normalize(str) {
  return str.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '');
}

// --- Authentification ---

function showAuth() {
  document.getElementById('auth-screen').hidden = false;
  document.getElementById('app-screen').hidden = true;
}

// L'utilisateur courant est-il mamie (admin) ? Pilote l'affichage des
// actions réservées (publier au catalogue, gérer les ingrédients).
let isUserAdmin = false;

async function showApp(username, admin = false) {
  isUserAdmin = admin;
  document.getElementById('auth-screen').hidden = true;
  document.getElementById('app-screen').hidden = false;
  document.getElementById('current-user').textContent = `👤 ${username}`;
  document.getElementById('ingredient-form').hidden = !admin;
  await Promise.all([loadCategories(), loadStepCatalog(), loadPantry(), loadShopping()]);
  refreshAll();
}

document.getElementById('login-form').onsubmit = async (e) => {
  e.preventDefault();
  const error = document.getElementById('login-error');
  error.textContent = '';
  try {
    const user = await api.post('/api/auth/login', {
      username: document.getElementById('login-username').value,
      password: document.getElementById('login-password').value,
    });
    showApp(user.username, user.admin);
  } catch (err) {
    error.textContent = err.message;
  }
};

document.getElementById('register-form').onsubmit = async (e) => {
  e.preventDefault();
  const error = document.getElementById('register-error');
  error.textContent = '';
  try {
    const user = await api.post('/api/auth/register', {
      username: document.getElementById('register-username').value,
      password: document.getElementById('register-password').value,
    });
    showApp(user.username, user.admin);
  } catch (err) {
    error.textContent = err.message;
  }
};

document.getElementById('logout-btn').onclick = async () => {
  await api.post('/api/auth/logout');
  showAuth();
};

// --- Navigation par onglets ---

const tabChips = document.querySelectorAll('nav.tabs .chip[data-tab]');
const userChipBtn = document.getElementById('user-chip-btn');
const userMenu = document.getElementById('user-menu');

function activateTab(tabId, chip) {
  tabChips.forEach((b) => b.classList.remove('active'));
  userChipBtn.classList.remove('active');
  document.querySelectorAll('section.tab-panel').forEach((s) => s.classList.remove('active'));
  if (chip) chip.classList.add('active');
  document.getElementById(tabId).classList.add('active');
}

tabChips.forEach((btn) => {
  btn.onclick = () => activateTab(btn.dataset.tab, btn);
});

// --- Menu « Le petit enfant » (ingrédients + déconnexion) ---

function closeUserMenu() {
  userMenu.hidden = true;
  userChipBtn.setAttribute('aria-expanded', 'false');
}

userChipBtn.onclick = (e) => {
  e.stopPropagation();
  const opening = userMenu.hidden;
  userMenu.hidden = !opening;
  userChipBtn.setAttribute('aria-expanded', String(opening));
};

document.addEventListener('click', (e) => {
  if (!userMenu.hidden && !document.getElementById('user-chip').contains(e.target)) closeUserMenu();
});

document.querySelector('.user-menu [data-tab]').onclick = (e) => {
  activateTab(e.currentTarget.dataset.tab, userChipBtn);
  closeUserMenu();
};

// --- Swipe horizontal entre onglets (mobile tactile uniquement) ---

(function initSwipeTabs() {
  if (!window.matchMedia('(max-width: 640px)').matches || !('ontouchstart' in window)) return;
  const order = ['tab-my-recipes', 'tab-pantry', 'tab-catalog', 'tab-add-recipe', 'tab-shopping'];
  let startX = 0;
  let startY = 0;
  let tracking = false;

  document.addEventListener('touchstart', (e) => {
    // Un seul doigt, en évitant les bords (geste « retour » du système).
    tracking = e.touches.length === 1
      && e.touches[0].clientX > 30
      && e.touches[0].clientX < window.innerWidth - 30;
    if (tracking) {
      startX = e.touches[0].clientX;
      startY = e.touches[0].clientY;
    }
  }, { passive: true });

  document.addEventListener('touchend', (e) => {
    if (!tracking) return;
    tracking = false;
    const dx = e.changedTouches[0].clientX - startX;
    const dy = e.changedTouches[0].clientY - startY;
    // Balayage franchement horizontal, sans voler le scroll vertical.
    if (Math.abs(dx) < 70 || Math.abs(dx) < Math.abs(dy) * 1.5) return;
    const activeChip = document.querySelector('nav.tabs .chip.active[data-tab]');
    const idx = activeChip ? order.indexOf(activeChip.dataset.tab) : -1;
    if (idx === -1) return;
    const nextId = dx < 0 ? order[idx + 1] : order[idx - 1];
    const nextChip = nextId && document.querySelector(`nav.tabs .chip[data-tab="${nextId}"]`);
    if (nextChip) nextChip.click();
  }, { passive: true });
})();

// --- Utilitaires ---

function groupByCategory(ingredients) {
  const groups = new Map();
  for (const ing of ingredients) {
    if (!groups.has(ing.category)) groups.set(ing.category, []);
    groups.get(ing.category).push(ing);
  }
  return [...groups.entries()].sort(([a], [b]) => a.localeCompare(b, 'fr'));
}

async function loadCategories() {
  const categories = await api.get('/api/categories');
  const select = document.getElementById('ingredient-category');
  select.innerHTML = '';
  for (const cat of categories) {
    const option = el('option', cat);
    option.value = cat;
    select.append(option);
  }
  const filter = document.getElementById('ingredient-filter');
  filter.innerHTML = '';
  const all = el('option', 'Toutes les catégories');
  all.value = '';
  filter.append(all);
  for (const cat of categories) {
    const option = el('option', cat);
    option.value = cat;
    filter.append(option);
  }
  filter.onchange = renderIngredientPicker;
  document.getElementById('ingredient-search').oninput = renderIngredientPicker;

  const pantryFilter = document.getElementById('pantry-filter');
  pantryFilter.innerHTML = '';
  const pantryAll = el('option', 'Toutes les catégories');
  pantryAll.value = '';
  pantryFilter.append(pantryAll);
  for (const cat of categories) {
    const option = el('option', cat);
    option.value = cat;
    pantryFilter.append(option);
  }
  pantryFilter.onchange = renderPantryPicker;
  document.getElementById('pantry-search').oninput = renderPantryPicker;
}

// --- Caverne de mamie baba (ingrédients dispos, persistés) ---

async function loadPantry() {
  const data = await api.get('/api/my/pantry');
  pantryIds = new Set(data.ingredientIds);
}

let pantrySaveTimer = null;
function schedulePantrySave() {
  clearTimeout(pantrySaveTimer);
  pantrySaveTimer = setTimeout(() => {
    api.put('/api/my/pantry', { ingredientIds: [...pantryIds] })
      .then(() => refreshMyRecipes()) // les badges « Réalisable » en dépendent
      .catch((err) => console.error('Sauvegarde caverne :', err));
  }, 400);
}

function renderPantryPicker() {
  const container = document.getElementById('pantry-checkboxes');
  const search = normalize(document.getElementById('pantry-search').value.trim());
  const categoryFilter = document.getElementById('pantry-filter').value;

  const visible = allIngredients.filter((ing) =>
    (!search || normalize(ing.name).includes(search)) &&
    (!categoryFilter || ing.category === categoryFilter)
  );

  const status = document.getElementById('pantry-status');
  status.textContent = pantryIds.size > 0
    ? `${pantryIds.size} ingrédient${pantryIds.size > 1 ? 's' : ''} dans ta caverne.`
    : 'Ta caverne est vide pour l\'instant.';

  container.innerHTML = '';
  if (visible.length === 0) {
    const empty = el('p', 'Aucun ingrédient ne correspond.');
    empty.className = 'picker-empty';
    container.append(empty);
    return;
  }

  for (const [category, items] of groupByCategory(visible)) {
    const title = el('h3', category);
    title.className = 'category';
    container.append(title);
    const grid = el('div');
    grid.className = 'checkbox-grid';
    for (const ing of items) {
      const selected = pantryIds.has(ing.id);
      const wrapper = el('div');
      wrapper.className = 'ingredient-choice';
      if (selected) wrapper.classList.add('checked');

      const label = el('label');
      const checkbox = el('input');
      checkbox.type = 'checkbox';
      checkbox.value = ing.id;
      checkbox.checked = selected;
      label.append(checkbox, ` ${ing.name}`);

      checkbox.onchange = () => {
        wrapper.classList.toggle('checked', checkbox.checked);
        if (checkbox.checked) {
          pantryIds.add(ing.id);
        } else {
          pantryIds.delete(ing.id);
        }
        status.textContent = pantryIds.size > 0
          ? `${pantryIds.size} ingrédient${pantryIds.size > 1 ? 's' : ''} dans ta caverne.`
          : 'Ta caverne est vide pour l\'instant.';
        schedulePantrySave();
      };

      wrapper.append(label);
      grid.append(wrapper);
    }
    container.append(grid);
  }
}

async function loadStepCatalog() {
  stepCatalog = await api.get('/api/step-catalog');
}

function getCheckedRecipeIngredients() {
  return [...recipeSelection.entries()].map(([id, sel]) => ({ id, name: sel.name }));
}

// --- Sélecteur d'ingrédients (recherche + filtre + panneau scrollable) ---

function renderIngredientPicker() {
  const container = document.getElementById('recipe-ingredients-checkboxes');
  const search = normalize(document.getElementById('ingredient-search').value.trim());
  const categoryFilter = document.getElementById('ingredient-filter').value;

  const visible = allIngredients.filter((ing) =>
    (!search || normalize(ing.name).includes(search)) &&
    (!categoryFilter || ing.category === categoryFilter)
  );

  container.innerHTML = '';
  if (visible.length === 0) {
    const empty = el('p', 'Aucun ingrédient ne correspond.');
    empty.className = 'picker-empty';
    container.append(empty);
    return;
  }

  for (const [category, items] of groupByCategory(visible)) {
    const title = el('h3', category);
    title.className = 'category';
    container.append(title);
    const grid = el('div');
    grid.className = 'checkbox-grid';
    for (const ing of items) {
      const selected = recipeSelection.get(ing.id);
      const wrapper = el('div');
      wrapper.className = 'ingredient-choice';
      if (selected) wrapper.classList.add('checked');

      const label = el('label');
      const checkbox = el('input');
      checkbox.type = 'checkbox';
      checkbox.value = ing.id;
      checkbox.checked = !!selected;
      label.append(checkbox, ` ${ing.name}`);

      const qty = el('input');
      qty.type = 'number';
      qty.min = '0';
      qty.step = 'any';
      qty.placeholder = 'Qté';
      qty.className = 'quantity-input';
      qty.value = selected?.quantity ?? '';

      const unit = el('span', ing.defaultUnit || 'g');
      unit.className = 'unit-label';

      checkbox.onchange = () => {
        wrapper.classList.toggle('checked', checkbox.checked);
        if (checkbox.checked) {
          recipeSelection.set(ing.id, { name: ing.name, quantity: '' });
          qty.focus();
        } else {
          recipeSelection.delete(ing.id);
          qty.value = '';
        }
        refreshStepChips();
      };

      qty.oninput = () => {
        const sel = recipeSelection.get(ing.id);
        if (sel) sel.quantity = qty.value;
      };

      wrapper.append(label, qty, unit);
      grid.append(wrapper);
    }
    container.append(grid);
  }
}

// --- Gestion des étapes du formulaire ---

function renumberSteps() {
  document.querySelectorAll('#steps-list .step-row').forEach((row, i) => {
    row.querySelector('.step-num').textContent = `${i + 1}.`;
  });
}

function refreshStepChips() {
  const available = getCheckedRecipeIngredients();
  document.querySelectorAll('#steps-list .step-row').forEach((row) => {
    const container = row.querySelector('.step-ings');
    const previouslyChecked = new Set(
      [...container.querySelectorAll('input:checked')].map((cb) => Number(cb.value))
    );
    container.innerHTML = '';
    for (const ing of available) {
      const label = el('label');
      const checkbox = el('input');
      checkbox.type = 'checkbox';
      checkbox.value = ing.id;
      checkbox.checked = previouslyChecked.has(ing.id);
      label.append(checkbox, ing.name);
      container.append(label);
    }
  });
}

function addStepRow() {
  const row = el('div');
  row.className = 'step-row';

  const num = el('span');
  num.className = 'step-num';

  const actionSelect = el('select');
  actionSelect.className = 'step-action';
  for (const action of stepCatalog.actions) {
    const option = el('option', `${action.emoji} ${action.label}`);
    option.value = action.key;
    actionSelect.append(option);
  }

  const utensilSelect = el('select');
  utensilSelect.className = 'step-utensil';
  const none = el('option', '— ustensile —');
  none.value = '';
  utensilSelect.append(none);
  for (const utensil of stepCatalog.utensils) {
    const option = el('option', utensil);
    option.value = utensil;
    utensilSelect.append(option);
  }

  const ings = el('div');
  ings.className = 'step-ings';

  const desc = el('input');
  desc.type = 'text';
  desc.className = 'step-desc';
  desc.placeholder = 'Détails (ex. en petits dés, à feu doux 10 min...)';

  const remove = el('button', '✕');
  remove.type = 'button';
  remove.className = 'delete';
  remove.onclick = () => {
    row.remove();
    renumberSteps();
  };

  row.append(num, actionSelect, utensilSelect, ings, desc, remove);
  document.getElementById('steps-list').append(row);
  refreshStepChips();
  renumberSteps();
}

document.getElementById('add-step-btn').onclick = addStepRow;

// --- Affichage des recettes ---

function formatIngredient(ing) {
  return ing.quantity != null ? `${ing.name} (${ing.quantity} ${ing.unit})` : ing.name;
}

function formatStep(step) {
  const action = stepCatalog.actions.find((a) => a.key === step.action);
  const parts = [`${action?.emoji ?? ''} ${action?.label ?? step.action}`];
  if (step.utensil) parts.push(`— ${step.utensil}`);
  if (step.ingredients.length > 0) {
    parts.push(`[${step.ingredients.map((i) => i.name).join(', ')}]`);
  }
  if (step.description) parts.push(`— ${step.description}`);
  return parts.join(' ');
}

function createImagePlaceholder() {
  const div = el('div', '🍽️');
  div.className = 'recipe-img-placeholder';
  return div;
}

// buttons : [{ label, className, onClick }], badges : [texte, ...]
function renderRecipe(recipe, buttons = [], badges = []) {
  const div = el('div');
  div.className = 'recipe';
  const title = el('strong', recipe.name);
  div.append(title);
  if (recipe.servings) {
    const servings = el('span', `👥 ${recipe.servings} pers.`);
    servings.className = 'servings';
    div.append(servings);
  }
  if (recipe.imageUrl) {
    const img = el('img');
    img.src = recipe.imageUrl;
    img.alt = recipe.name;
    img.loading = 'lazy';
    img.className = 'recipe-img';
    img.onerror = () => { img.replaceWith(createImagePlaceholder()); };
    div.append(img);
  } else {
    div.append(createImagePlaceholder());
  }
  if (badges.length > 0) {
    const wrapper = el('div');
    wrapper.className = 'badges';
    for (const badge of badges) {
      const b = el('span', badge);
      b.className = 'badge';
      wrapper.append(b);
    }
    div.append(wrapper);
  }
  const ingDiv = el('div');
  ingDiv.className = 'ing-list';
  ingDiv.append(el('div', 'Ingrédients :'));
  const ul = el('ul');
  ul.className = 'ing-vertical';
  for (const ing of recipe.ingredients) {
    ul.append(el('li', formatIngredient(ing)));
  }
  ingDiv.append(ul);
  div.append(ingDiv);
  if (recipe.steps && recipe.steps.length > 0) {
    const ol = el('ol');
    ol.className = 'steps';
    for (const step of recipe.steps) {
      ol.append(el('li', formatStep(step)));
    }
    div.append(ol);
  }
  if (buttons.length > 0) {
    const actions = el('div');
    actions.className = 'recipe-actions';
    for (const { label, className, onClick } of buttons) {
      const btn = el('button', label);
      btn.className = className;
      btn.onclick = onClick;
      actions.append(btn);
    }
    div.append(actions);
  }
  return div;
}

// Une recette est réalisable si tous ses ingrédients sont dans la caverne.
function isFeasible(recipe) {
  return recipe.ingredients.length > 0
    && recipe.ingredients.every((ing) => pantryIds.has(ing.id));
}

// Réalisables d'abord (tri stable), quand la caverne n'est pas vide.
function feasibleFirst(recipes) {
  if (pantryIds.size === 0) return recipes;
  return [...recipes].sort((a, b) => Number(isFeasible(b)) - Number(isFeasible(a)));
}

async function refreshMyRecipes() {
  myRecipes = await api.get('/api/my/recipes');
  const container = document.getElementById('my-recipes');
  container.innerHTML = '';
  if (myRecipes.created.length === 0 && myRecipes.saved.length === 0) {
    const empty = el('p', 'Aucune recette pour l\'instant. Crée-en une dans l\'onglet "Mamie invente une recette" ou choisis-en dans l\'onglet "Les recettes de mamie" !');
    empty.className = 'picker-empty';
    container.append(empty);
  }
  for (const recipe of feasibleFirst(myRecipes.created)) {
    container.append(renderRecipe(recipe, [{
      label: 'Supprimer',
      className: 'delete',
      onClick: async () => {
        await api.delete(`/api/my/recipes/${recipe.id}`);
        refreshAll();
      },
    }], isFeasible(recipe) ? ['✓ Réalisable'] : []));
  }
  for (const recipe of feasibleFirst(myRecipes.saved)) {
    const badges = isFeasible(recipe) ? ['✓ Réalisable', 'catalogue'] : ['catalogue'];
    container.append(renderRecipe(recipe, [{
      label: 'Retirer de mes recettes',
      className: 'secondary',
      onClick: async () => {
        await api.delete(`/api/my/recipes/save/${recipe.id}`);
        refreshAll();
      },
    }], badges));
  }
  renderShoppingPicker();
  renderMyCreatedRecipes();
}

// --- Liste de courses (persistée côté serveur) ---

// Recettes affichées dans l'onglet courses (créées + choisies), index = dataset.index
let shoppingRecipes = [];

async function loadShopping() {
  shoppingStore = await api.get('/api/my/shopping');
}

// Sélection persistée : lue depuis les lignes de recettes cochées.
function readShoppingSelectionFromDom() {
  return [...document.querySelectorAll('#shopping-recipes .shopping-recipe')]
    .filter((row) => row.querySelector('input[type="checkbox"]').checked)
    .map((row) => ({
      source: row.dataset.source,
      recipeId: Number(row.dataset.recipeId),
      persons: Number(row.querySelector('input[type="number"]').value) || 1,
    }));
}

let shoppingSelectionTimer = null;
function scheduleShoppingSelectionSave() {
  clearTimeout(shoppingSelectionTimer);
  shoppingSelectionTimer = setTimeout(() => {
    api.put('/api/my/shopping/selection', { selection: readShoppingSelectionFromDom() })
      .catch((err) => console.error('Sauvegarde sélection courses :', err));
  }, 400);
}

function renderShoppingPicker() {
  shoppingRecipes = [...myRecipes.created, ...myRecipes.saved];
  const container = document.getElementById('shopping-recipes');
  container.innerHTML = '';
  if (shoppingRecipes.length === 0) {
    const empty = el('p', 'Aucune recette disponible. Crée-en une ou choisis-en dans le catalogue !');
    empty.className = 'picker-empty';
    container.append(empty);
    renderStoredShoppingList();
    return;
  }
  // Restaure la sélection persistée (clé = source + id de recette).
  const savedSelection = new Map(
    shoppingStore.selection.map((entry) => [`${entry.source}:${entry.recipeId}`, entry])
  );
  for (const [index, recipe] of shoppingRecipes.entries()) {
    const source = index < myRecipes.created.length ? 'created' : 'catalog';
    const saved = savedSelection.get(`${source}:${recipe.id}`);

    const row = el('div');
    row.className = 'shopping-recipe';
    row.dataset.index = index;
    row.dataset.source = source;
    row.dataset.recipeId = recipe.id;

    const label = el('label');
    const checkbox = el('input');
    checkbox.type = 'checkbox';
    checkbox.checked = !!saved;
    checkbox.onchange = scheduleShoppingSelectionSave;
    label.append(checkbox, ` ${recipe.name}`);

    const persons = el('input');
    persons.type = 'number';
    persons.min = '1';
    persons.step = '1';
    persons.value = saved?.persons ?? recipe.servings ?? 4;
    persons.onchange = scheduleShoppingSelectionSave;

    const personsLabel = el('span', 'pers.');
    personsLabel.className = 'shopping-persons';

    row.append(label, persons, personsLabel);
    container.append(row);
  }
  renderStoredShoppingList();
}

function roundQuantity(qty) {
  const rounded = qty >= 10 ? Math.round(qty) : Math.round(qty * 10) / 10;
  return rounded;
}

// Rend un item de liste : coche + libellé, coche persistée par PATCH.
function renderShoppingItem(container, item, label) {
  const row = el('div');
  row.className = 'shopping-item';
  const checkbox = el('input');
  checkbox.type = 'checkbox';
  checkbox.checked = !!item.checked;
  checkbox.onchange = () => {
    item.checked = checkbox.checked;
    api.patch(`/api/my/shopping/items/${item.id}`, { checked: checkbox.checked })
      .catch((err) => console.error('Coche liste de courses :', err));
  };
  const text = el('span', label);
  row.append(checkbox, text);
  container.append(row);
}

// Rend la liste stockée (regroupée par catégorie + section caverne).
// Noms et catégories résolus via allIngredients (les items n'ont que des ids).
function renderStoredShoppingList() {
  const container = document.getElementById('shopping-list');
  container.innerHTML = '';
  if (shoppingStore.items.length === 0) return;

  const infoById = new Map(allIngredients.map((ing) => [ing.id, ing]));
  const enriched = shoppingStore.items.map((item) => ({
    ...item,
    name: infoById.get(item.id)?.name ?? `#${item.id}`,
    category: infoById.get(item.id)?.category ?? 'Autre',
  }));

  const toBuy = enriched.filter((item) => !item.inPantry);
  const fromPantry = enriched.filter((item) => item.inPantry);

  const title = el('h2', '🛒 Ma liste de courses');
  container.append(title);

  const groups = new Map();
  for (const item of toBuy) {
    if (!groups.has(item.category)) groups.set(item.category, []);
    groups.get(item.category).push(item);
  }
  for (const [category, categoryItems] of [...groups.entries()].sort(([a], [b]) => a.localeCompare(b, 'fr'))) {
    const heading = el('h3', category);
    heading.className = 'category';
    container.append(heading);
    for (const item of categoryItems.sort((a, b) => a.name.localeCompare(b.name, 'fr'))) {
      const label = item.quantity != null ? `${item.name} — ${item.quantity} ${item.unit}` : item.name;
      renderShoppingItem(container, item, label);
    }
  }

  if (fromPantry.length > 0) {
    const heading = el('h3', 'Déjà dans la caverne de mamie baba');
    heading.className = 'category';
    container.append(heading);
    for (const item of fromPantry.sort((a, b) => a.name.localeCompare(b.name, 'fr'))) {
      const label = item.quantity != null ? `${item.name} — ${item.quantity} ${item.unit}` : item.name;
      renderShoppingItem(container, item, label);
    }
  }
}

async function generateShoppingList() {
  const error = document.getElementById('shopping-error');
  error.textContent = '';
  const selection = readShoppingSelectionFromDom();
  if (selection.length === 0) {
    error.textContent = 'Coche au moins une recette.';
    return;
  }

  const categoryById = new Map(allIngredients.map((ing) => [ing.id, ing.category]));
  const aggregated = new Map(); // id -> { id, quantity|null, unit }

  for (const entry of selection) {
    const pool = entry.source === 'created' ? myRecipes.created : myRecipes.saved;
    const recipe = pool.find((r) => r.id === entry.recipeId);
    if (!recipe) continue;
    const scale = entry.persons / (recipe.servings || 4);
    for (const ing of recipe.ingredients) {
      if (ing.quantity == null) {
        if (!aggregated.has(ing.id)) aggregated.set(ing.id, { id: ing.id, quantity: null, unit: ing.unit });
        continue;
      }
      const current = aggregated.get(ing.id) ?? { id: ing.id, quantity: 0, unit: ing.unit };
      current.quantity += ing.quantity * scale;
      aggregated.set(ing.id, current);
    }
  }

  // Déduction caverne : les ingrédients dispos partent dans la section
  // « Déjà dans la caverne » (cochés d'office côté serveur).
  const items = [...aggregated.values()].map((item) => ({
    id: item.id,
    quantity: item.quantity != null ? roundQuantity(item.quantity) : null,
    unit: item.unit,
    inPantry: pantryIds.has(item.id),
  }));

  await api.put('/api/my/shopping/selection', { selection });
  await api.put('/api/my/shopping/items', { items });
  await loadShopping();
  renderStoredShoppingList();
}

document.getElementById('shopping-generate').onclick = () => {
  generateShoppingList().catch((err) => {
    document.getElementById('shopping-error').textContent = err.message;
  });
};

let catalogCache = [];

async function refreshCatalogRecipes() {
  catalogCache = await api.get('/api/catalog/recipes');
  renderCatalogRecipes();
}

function renderCatalogRecipes() {
  const savedIds = new Set(myRecipes.savedIds);
  const container = document.getElementById('catalog-recipes');
  container.innerHTML = '';
  if (catalogCache.length === 0) {
    const empty = el('p', isUserAdmin
      ? 'Le catalogue est vide. Publie une recette avec la case "Publier dans le catalogue" !'
      : 'Le catalogue est vide pour l\'instant. Mamie n\'a encore rien publié !');
    empty.className = 'picker-empty';
    container.append(empty);
    return;
  }
  const search = normalize(document.getElementById('catalog-search').value.trim());
  const matches = (recipe) =>
    !search ||
    normalize(recipe.name).includes(search) ||
    recipe.ingredients.some((ing) => normalize(ing.name).includes(search));
  const visible = catalogCache.filter(matches);
  if (visible.length === 0) {
    const empty = el('p', 'Aucune recette ne correspond à la recherche.');
    empty.className = 'picker-empty';
    container.append(empty);
    return;
  }
  for (const recipe of visible) {
    const isSaved = savedIds.has(recipe.id);
    container.append(renderRecipe(recipe, [{
      label: isSaved ? '✓ Dans mes recettes' : '＋ Ajouter à mes recettes',
      className: 'secondary',
      onClick: async () => {
        if (isSaved) {
          await api.delete(`/api/my/recipes/save/${recipe.id}`);
        } else {
          await api.post(`/api/my/recipes/save/${recipe.id}`);
        }
        refreshAll();
      },
    }]));
  }
}

document.getElementById('catalog-search').oninput = renderCatalogRecipes;

async function refreshIngredients() {
  allIngredients = await api.get('/api/ingredients');

  // Retire des sélections les ingrédients qui n'existent plus
  const knownIds = new Set(allIngredients.map((i) => i.id));
  for (const id of recipeSelection.keys()) {
    if (!knownIds.has(id)) recipeSelection.delete(id);
  }
  let pantryPruned = false;
  for (const id of pantryIds) {
    if (!knownIds.has(id)) {
      pantryIds.delete(id);
      pantryPruned = true;
    }
  }
  if (pantryPruned) {
    api.put('/api/my/pantry', { ingredientIds: [...pantryIds] })
      .catch((err) => console.error('Sauvegarde caverne :', err));
  }

  // Liste des ingrédients (onglet gestion), groupée par catégorie
  const list = document.getElementById('ingredient-list');
  list.innerHTML = '';
  for (const [category, items] of groupByCategory(allIngredients)) {
    const title = el('h3', `${category} (${items.length})`);
    title.className = 'category';
    list.append(title);
    const tags = el('div');
    tags.className = 'tags';
    for (const ing of items) {
      const tag = el('span');
      tag.className = 'tag';
      tag.append(el('span', ing.name));
      if (isUserAdmin) {
        const btn = el('button', '✕');
        btn.className = 'delete';
        btn.onclick = async () => {
          await api.delete(`/api/ingredients/${ing.id}`);
          refreshAll();
        };
        tag.append(btn);
      }
      tags.append(tag);
    }
    list.append(tags);
  }

  renderIngredientPicker();
  renderPantryPicker();
  // La liste stockée a besoin des noms/catégories d'ingrédients.
  renderStoredShoppingList();
}

// --- Formulaires ---

document.getElementById('ingredient-form').onsubmit = async (e) => {
  e.preventDefault();
  const input = document.getElementById('ingredient-name');
  const category = document.getElementById('ingredient-category');
  const error = document.getElementById('ingredient-error');
  error.textContent = '';
  try {
    await api.post('/api/ingredients', { name: input.value, category: category.value });
    input.value = '';
    refreshAll();
  } catch (err) {
    error.textContent = err.message;
  }
};

// --- Champ image du formulaire de recette ---

// Image du formulaire : URL externe ou chemin /images/user/... après upload.
let formImageUrl = null;

function renderImageField() {
  const preview = document.getElementById('recipe-image-preview');
  preview.hidden = !formImageUrl;
  preview.src = formImageUrl || '';
  document.getElementById('recipe-image-clear').hidden = !formImageUrl;
}

document.getElementById('recipe-image-url').oninput = (e) => {
  formImageUrl = e.target.value.trim() || null;
  renderImageField();
};

document.getElementById('recipe-image-file').onchange = async (e) => {
  const file = e.target.files[0];
  const error = document.getElementById('recipe-image-error');
  error.textContent = '';
  if (!file) return;
  try {
    const dataUrl = await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = reject;
      reader.readAsDataURL(file);
    });
    const { url } = await api.post('/api/my/images', { dataUrl });
    formImageUrl = url;
    document.getElementById('recipe-image-url').value = url;
    renderImageField();
  } catch (err) {
    error.textContent = err.message;
  } finally {
    e.target.value = '';
  }
};

document.getElementById('recipe-image-clear').onclick = () => {
  formImageUrl = null;
  document.getElementById('recipe-image-url').value = '';
  document.getElementById('recipe-image-error').textContent = '';
  renderImageField();
};

// --- Mode édition du formulaire de recette ---

let editingRecipeId = null;

function setFormMode(edit) {
  document.getElementById('recipe-form-title').textContent = edit ? 'Modifier la recette' : 'Ajouter une recette';
  document.getElementById('recipe-submit-btn').textContent = edit ? 'Enregistrer les modifications' : 'Ajouter la recette';
  document.getElementById('recipe-publish-row').hidden = edit || !isUserAdmin;
  document.getElementById('recipe-cancel-btn').hidden = !edit;
}

function resetRecipeForm() {
  editingRecipeId = null;
  document.getElementById('recipe-form').reset();
  document.getElementById('recipe-error').textContent = '';
  recipeSelection.clear();
  document.getElementById('steps-list').innerHTML = '';
  formImageUrl = null;
  document.getElementById('recipe-image-url').value = '';
  document.getElementById('recipe-image-error').textContent = '';
  renderImageField();
  setFormMode(false);
  renderIngredientPicker();
}

function startEdit(recipe) {
  resetRecipeForm();
  editingRecipeId = recipe.id;
  document.getElementById('recipe-name').value = recipe.name;
  document.getElementById('recipe-servings').value = recipe.servings || 4;
  formImageUrl = recipe.imageUrl ?? null;
  document.getElementById('recipe-image-url').value = recipe.imageUrl ?? '';
  renderImageField();
  for (const ing of recipe.ingredients) {
    recipeSelection.set(ing.id, { name: ing.name, quantity: ing.quantity ?? '' });
  }
  renderIngredientPicker();
  for (const step of recipe.steps) {
    addStepRow();
    const row = document.querySelector('#steps-list .step-row:last-child');
    row.querySelector('.step-action').value = step.action;
    row.querySelector('.step-utensil').value = step.utensil ?? '';
    row.querySelector('.step-desc').value = step.description ?? '';
    const stepIngIds = new Set(step.ingredients.map((i) => i.id));
    for (const cb of row.querySelectorAll('.step-ings input')) {
      cb.checked = stepIngIds.has(Number(cb.value));
    }
  }
  setFormMode(true);
  document.getElementById('recipe-form-title').scrollIntoView({ behavior: 'smooth' });
}

document.getElementById('recipe-cancel-btn').onclick = resetRecipeForm;

// Liste de mes recettes créées (onglet Gestion), avec bouton Modifier.
function renderMyCreatedRecipes() {
  const container = document.getElementById('my-created-recipes');
  container.innerHTML = '';
  if (myRecipes.created.length === 0) {
    const empty = el('p', 'Aucune recette créée pour l\'instant.');
    empty.className = 'picker-empty';
    container.append(empty);
    return;
  }
  for (const recipe of myRecipes.created) {
    const row = el('div');
    row.className = 'edit-recipe-row';
    const name = el('span', `${recipe.name} (${recipe.servings || 4} pers.)`);
    name.className = 'name';
    const editBtn = el('button', '✏️ Modifier');
    editBtn.className = 'secondary';
    editBtn.onclick = () => startEdit(recipe);
    row.append(name, editBtn);
    container.append(row);
  }
}

document.getElementById('recipe-form').onsubmit = async (e) => {
  e.preventDefault();
  const error = document.getElementById('recipe-error');
  error.textContent = '';
  const ingredients = [...recipeSelection.entries()].map(([id, sel]) => ({
    id,
    quantity: sel.quantity || null,
  }));
  const steps = [...document.querySelectorAll('#steps-list .step-row')].map((row) => ({
    action: row.querySelector('.step-action').value,
    utensil: row.querySelector('.step-utensil').value || null,
    description: row.querySelector('.step-desc').value,
    ingredientIds: [...row.querySelectorAll('.step-ings input:checked')].map((cb) => Number(cb.value)),
  }));
  try {
    if (editingRecipeId !== null) {
      await api.put(`/api/my/recipes/${editingRecipeId}`, {
        name: document.getElementById('recipe-name').value,
        servings: document.getElementById('recipe-servings').value,
        ingredients,
        steps,
        imageUrl: formImageUrl,
      });
    } else {
      await api.post('/api/my/recipes', {
        name: document.getElementById('recipe-name').value,
        servings: document.getElementById('recipe-servings').value,
        ingredients,
        steps,
        imageUrl: formImageUrl,
        publish: document.getElementById('recipe-publish').checked,
      });
    }
    resetRecipeForm();
    refreshAll();
  } catch (err) {
    error.textContent = err.message;
  }
};

function refreshAll() {
  refreshIngredients();
  refreshMyRecipes().then(refreshCatalogRecipes);
}

// --- Démarrage : session existante ? ---

(async () => {
  try {
    const me = await api.get('/api/auth/me');
    showApp(me.username, me.admin);
  } catch {
    showAuth();
  }
})();
