// Caverne (ingrédients dispos) et liste de courses persistante.
// Tout vit dans la base personnelle (userDb) ; les ids d'ingrédients sont
// validés contre le catalogue (catalogDb), sans FK inter-bases.

// --- Caverne ---

export function getPantry(userDb) {
  return userDb.prepare('SELECT ingredient_id AS id FROM pantry ORDER BY ingredient_id').all().map((r) => r.id);
}

// Remplace tout le contenu de la caverne. Les ids inconnus du catalogue
// sont rejetés ; les doublons sont ignorés.
export function setPantry(userDb, ids, catalogDb) {
  if (!Array.isArray(ids)) {
    throw new Error('Les ingrédients de la caverne doivent être une liste');
  }
  const unique = [...new Set(ids.map(Number))];
  for (const id of unique) {
    if (!Number.isInteger(id)) {
      throw new Error('Un ou plusieurs ingrédients sont inconnus');
    }
  }
  if (unique.length > 0) {
    const placeholders = unique.map(() => '?').join(',');
    const found = catalogDb.prepare(`SELECT COUNT(*) AS n FROM ingredients WHERE id IN (${placeholders})`).get(...unique).n;
    if (found !== unique.length) {
      throw new Error('Un ou plusieurs ingrédients sont inconnus');
    }
  }
  userDb.exec('BEGIN');
  try {
    userDb.prepare('DELETE FROM pantry').run();
    const stmt = userDb.prepare('INSERT INTO pantry (ingredient_id) VALUES (?)');
    for (const id of unique) {
      stmt.run(id);
    }
    userDb.exec('COMMIT');
  } catch (err) {
    userDb.exec('ROLLBACK');
    throw err;
  }
  return getPantry(userDb);
}

// --- Sélection de recettes de l'onglet courses ---

// selection : [{ source: 'created' | 'catalog', recipeId, persons }]
export function setShoppingSelection(userDb, selection) {
  if (!Array.isArray(selection)) {
    throw new Error('La sélection doit être une liste');
  }
  const rows = selection.map((entry) => {
    const source = entry?.source;
    const recipeId = Number(entry?.recipeId);
    const persons = Number(entry?.persons);
    if (source !== 'created' && source !== 'catalog') {
      throw new Error('Source de recette inconnue');
    }
    if (!Number.isInteger(recipeId)) {
      throw new Error('Recette inconnue dans la sélection');
    }
    if (!Number.isInteger(persons) || persons < 1) {
      throw new Error('Le nombre de personnes doit être un entier positif');
    }
    return { source, recipeId, persons };
  });
  userDb.exec('BEGIN');
  try {
    userDb.prepare('DELETE FROM shopping_selection').run();
    const stmt = userDb.prepare('INSERT INTO shopping_selection (source, recipe_id, persons) VALUES (?, ?, ?)');
    for (const row of rows) {
      stmt.run(row.source, row.recipeId, row.persons);
    }
    userDb.exec('COMMIT');
  } catch (err) {
    userDb.exec('ROLLBACK');
    throw err;
  }
}

function getShoppingSelection(userDb) {
  return userDb.prepare(
    "SELECT source, recipe_id AS recipeId, persons FROM shopping_selection ORDER BY source, recipe_id"
  ).all();
}

// --- Liste de courses générée ---

function getShoppingItems(userDb) {
  return userDb.prepare(
    'SELECT ingredient_id AS id, quantity, unit, checked, in_pantry AS inPantry FROM shopping_items ORDER BY ingredient_id'
  ).all().map((row) => ({
    ...row,
    checked: !!row.checked,
    inPantry: !!row.inPantry,
  }));
}

// Enregistre la liste générée côté client. Les coches (checked) des
// ingrédients déjà présents sont préservées ; les items disparus sont
// supprimés. items : [{ id, quantity|null, unit, checked?, inPantry? }]
export function saveShoppingItems(userDb, items) {
  if (!Array.isArray(items)) {
    throw new Error('La liste de courses doit être une liste');
  }
  const normalized = items.map((item) => {
    const id = Number(item?.id);
    if (!Number.isInteger(id)) {
      throw new Error('Un ou plusieurs ingrédients sont inconnus');
    }
    const quantity = item.quantity === undefined || item.quantity === null ? null : Number(item.quantity);
    if (quantity !== null && (!Number.isFinite(quantity) || quantity <= 0)) {
      throw new Error('La quantité doit être un nombre positif');
    }
    return {
      id,
      quantity,
      unit: (item.unit ?? 'g') || 'g',
      checked: item.checked ? 1 : 0,
      inPantry: item.inPantry ? 1 : 0,
    };
  });
  userDb.exec('BEGIN');
  try {
    const existing = new Map(
      userDb.prepare('SELECT ingredient_id AS id, checked, in_pantry AS inPantry FROM shopping_items').all()
        .map((r) => [r.id, r])
    );
    userDb.prepare('DELETE FROM shopping_items').run();
    const stmt = userDb.prepare(
      'INSERT INTO shopping_items (ingredient_id, quantity, unit, checked, in_pantry) VALUES (?, ?, ?, ?, ?)'
    );
    for (const item of normalized) {
      // Règles de coche à la régénération :
      // - dans la caverne → toujours coché (section « Déjà dans la caverne »)
      // - était dans la caverne et n'y est plus → décoché (redevient à acheter)
      // - sinon la coche posée manuellement survit ; à défaut, celle envoyée.
      const previous = existing.get(item.id);
      const checked = item.inPantry ? 1 : previous?.inPantry ? 0 : (previous?.checked ?? item.checked);
      stmt.run(item.id, item.quantity, item.unit, checked, item.inPantry);
    }
    userDb.exec('COMMIT');
  } catch (err) {
    userDb.exec('ROLLBACK');
    throw err;
  }
}

export function setShoppingItemChecked(userDb, ingredientId, checked) {
  const id = Number(ingredientId);
  if (!Number.isInteger(id)) {
    throw new Error('Ingrédient inconnu');
  }
  const result = userDb.prepare('UPDATE shopping_items SET checked = ? WHERE ingredient_id = ?')
    .run(checked ? 1 : 0, id);
  return result.changes > 0;
}

export function getShopping(userDb) {
  return { selection: getShoppingSelection(userDb), items: getShoppingItems(userDb) };
}
