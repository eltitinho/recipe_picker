import { describe, it, expect, beforeEach } from 'vitest';
import { createCatalogDb, createUserDb } from '../src/db.js';
import { addIngredient } from '../src/ingredients.js';
import {
  getPantry, setPantry, getShopping, setShoppingSelection,
  saveShoppingItems, setShoppingItemChecked,
} from '../src/pantry.js';

let catalogDb, userDb;
let tomate, oignon, pates;

beforeEach(() => {
  catalogDb = createCatalogDb(':memory:');
  userDb = createUserDb(':memory:');
  tomate = addIngredient(catalogDb, 'Tomate');
  oignon = addIngredient(catalogDb, 'Oignon');
  pates = addIngredient(catalogDb, 'Pâtes');
});

describe('caverne (pantry)', () => {
  it('est vide au départ', () => {
    expect(getPantry(userDb)).toEqual([]);
  });

  it('stocke et relit les ingrédients dispos', () => {
    setPantry(userDb, [tomate.id, pates.id], catalogDb);
    expect(getPantry(userDb)).toEqual([tomate.id, pates.id].sort((a, b) => a - b));
  });

  it('remplace tout le contenu et ignore les doublons', () => {
    setPantry(userDb, [tomate.id, tomate.id, pates.id], catalogDb);
    expect(getPantry(userDb)).toHaveLength(2);
    setPantry(userDb, [oignon.id], catalogDb);
    expect(getPantry(userDb)).toEqual([oignon.id]);
  });

  it('accepte les ids sous forme de chaînes', () => {
    setPantry(userDb, [String(tomate.id)], catalogDb);
    expect(getPantry(userDb)).toEqual([tomate.id]);
  });

  it('refuse les ingrédients inconnus du catalogue', () => {
    expect(() => setPantry(userDb, [tomate.id, 99999], catalogDb)).toThrow('inconnus');
    // Rien n'est écrit en cas d'erreur
    expect(getPantry(userDb)).toEqual([]);
  });

  it('refuse une entrée qui n\'est pas une liste', () => {
    expect(() => setPantry(userDb, 'tomate', catalogDb)).toThrow('liste');
  });
});

describe('sélection de recettes (courses)', () => {
  it('stocke et relit la sélection créée + catalogue', () => {
    setShoppingSelection(userDb, [
      { source: 'created', recipeId: 3, persons: 2 },
      { source: 'catalog', recipeId: 12, persons: 6 },
    ]);
    const { selection } = getShopping(userDb);
    expect(selection).toHaveLength(2);
    expect(selection).toContainEqual({ source: 'created', recipeId: 3, persons: 2 });
    expect(selection).toContainEqual({ source: 'catalog', recipeId: 12, persons: 6 });
  });

  it('remplace la sélection précédente', () => {
    setShoppingSelection(userDb, [{ source: 'created', recipeId: 3, persons: 2 }]);
    setShoppingSelection(userDb, [{ source: 'catalog', recipeId: 7, persons: 4 }]);
    expect(getShopping(userDb).selection).toEqual([{ source: 'catalog', recipeId: 7, persons: 4 }]);
  });

  it('distingue une recette créée d\'une recette catalogue de même id', () => {
    setShoppingSelection(userDb, [
      { source: 'created', recipeId: 5, persons: 2 },
      { source: 'catalog', recipeId: 5, persons: 8 },
    ]);
    expect(getShopping(userDb).selection).toHaveLength(2);
  });

  it('valide source et nombre de personnes', () => {
    expect(() => setShoppingSelection(userDb, [{ source: 'mars', recipeId: 1, persons: 2 }])).toThrow('Source');
    expect(() => setShoppingSelection(userDb, [{ source: 'created', recipeId: 1, persons: 0 }])).toThrow('personnes');
    expect(() => setShoppingSelection(userDb, 'recette')).toThrow('liste');
  });
});

describe('liste de courses générée', () => {
  it('stocke et relit les items avec quantités', () => {
    saveShoppingItems(userDb, [
      { id: tomate.id, quantity: 500, unit: 'g' },
      { id: pates.id, quantity: null, unit: 'g' },
    ]);
    const { items } = getShopping(userDb);
    expect(items).toHaveLength(2);
    const tomateItem = items.find((i) => i.id === tomate.id);
    expect(tomateItem).toMatchObject({ quantity: 500, unit: 'g', checked: false, inPantry: false });
    const patesItem = items.find((i) => i.id === pates.id);
    expect(patesItem.quantity).toBeNull();
  });

  it('coche et décoche un item', () => {
    saveShoppingItems(userDb, [{ id: tomate.id, quantity: 500, unit: 'g' }]);
    expect(setShoppingItemChecked(userDb, tomate.id, true)).toBe(true);
    expect(getShopping(userDb).items[0].checked).toBe(true);
    expect(setShoppingItemChecked(userDb, tomate.id, false)).toBe(true);
    expect(getShopping(userDb).items[0].checked).toBe(false);
    expect(setShoppingItemChecked(userDb, 99999, true)).toBe(false);
  });

  it('préserve les coches à la régénération', () => {
    saveShoppingItems(userDb, [
      { id: tomate.id, quantity: 500, unit: 'g' },
      { id: oignon.id, quantity: 2, unit: 'pièce' },
    ]);
    setShoppingItemChecked(userDb, tomate.id, true);
    saveShoppingItems(userDb, [
      { id: tomate.id, quantity: 600, unit: 'g' },
      { id: oignon.id, quantity: 3, unit: 'pièce' },
      { id: pates.id, quantity: 250, unit: 'g' },
    ]);
    const { items } = getShopping(userDb);
    expect(items.find((i) => i.id === tomate.id)).toMatchObject({ checked: true, quantity: 600 });
    expect(items.find((i) => i.id === oignon.id).checked).toBe(false);
    expect(items.find((i) => i.id === pates.id).checked).toBe(false);
  });

  it('supprime les items absents de la nouvelle liste', () => {
    saveShoppingItems(userDb, [{ id: tomate.id, quantity: 500, unit: 'g' }]);
    saveShoppingItems(userDb, [{ id: pates.id, quantity: 250, unit: 'g' }]);
    const { items } = getShopping(userDb);
    expect(items).toHaveLength(1);
    expect(items[0].id).toBe(pates.id);
  });

  it('coche d\'office les items déduits via la caverne', () => {
    saveShoppingItems(userDb, [
      { id: tomate.id, quantity: 500, unit: 'g', inPantry: true },
      { id: pates.id, quantity: 250, unit: 'g' },
    ]);
    const { items } = getShopping(userDb);
    expect(items.find((i) => i.id === tomate.id)).toMatchObject({ checked: true, inPantry: true });
    expect(items.find((i) => i.id === pates.id)).toMatchObject({ checked: false, inPantry: false });
  });

  it('décoche un item qui sort de la caverne, garde la coche sinon', () => {
    saveShoppingItems(userDb, [
      { id: tomate.id, quantity: 500, unit: 'g', inPantry: true },
      { id: oignon.id, quantity: 2, unit: 'pièce' },
    ]);
    setShoppingItemChecked(userDb, oignon.id, true);
    // Régénération : la tomate n'est plus dans la caverne
    saveShoppingItems(userDb, [
      { id: tomate.id, quantity: 500, unit: 'g' },
      { id: oignon.id, quantity: 2, unit: 'pièce' },
    ]);
    const { items } = getShopping(userDb);
    expect(items.find((i) => i.id === tomate.id)).toMatchObject({ checked: false, inPantry: false });
    expect(items.find((i) => i.id === oignon.id).checked).toBe(true);
  });

  it('valide les items', () => {
    expect(() => saveShoppingItems(userDb, 'tomate')).toThrow('liste');
    expect(() => saveShoppingItems(userDb, [{ id: 'x' }])).toThrow('inconnus');
    expect(() => saveShoppingItems(userDb, [{ id: tomate.id, quantity: -3 }])).toThrow('positif');
  });
});
