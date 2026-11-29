import { describe, it, expect, beforeEach } from 'vitest';
import { createHmac } from 'node:crypto';
import { createUsersDb } from '../src/db.js';
import {
  hashPassword, verifyPassword, register, login,
  createToken, verifyToken, isAdmin,
} from '../src/auth.js';
import { createApp } from '../src/server.js';

const SECRET = 'test-secret';
let db;

beforeEach(() => {
  db = createUsersDb(':memory:');
});

describe('mots de passe', () => {
  it('hash et vérifie un mot de passe', () => {
    const hash = hashPassword('motdepasse');
    expect(hash).toMatch(/^scrypt:/);
    expect(verifyPassword('motdepasse', hash)).toBe(true);
    expect(verifyPassword('autre', hash)).toBe(false);
  });

  it('deux hash du même mot de passe sont différents (sel aléatoire)', () => {
    expect(hashPassword('abc123')).not.toBe(hashPassword('abc123'));
  });
});

describe('register / login', () => {
  it('inscrit un utilisateur et le connecte', () => {
    const user = register(db, 'Kristian', 'secret1');
    expect(user.username).toBe('kristian');
    expect(login(db, 'kristian', 'secret1')).toEqual({ username: 'kristian' });
  });

  it('normalise le nom en minuscules', () => {
    register(db, 'KRIS-tian_2', 'secret1');
    expect(login(db, 'kris-tian_2', 'secret1')).not.toBeNull();
  });

  it('refuse les noms invalides', () => {
    expect(() => register(db, 'a', 'secret1')).toThrow('utilisateur');
    expect(() => register(db, 'nom avec espaces', 'secret1')).toThrow('utilisateur');
    expect(() => register(db, '../etc', 'secret1')).toThrow('utilisateur');
  });

  it('refuse les mots de passe trop courts', () => {
    expect(() => register(db, 'kristian', '12345')).toThrow('mot de passe');
  });

  it('refuse les doublons', () => {
    register(db, 'kristian', 'secret1');
    expect(() => register(db, 'Kristian', 'secret2')).toThrow('déjà pris');
  });

  it('rejette un mauvais mot de passe ou un utilisateur inconnu', () => {
    register(db, 'kristian', 'secret1');
    expect(login(db, 'kristian', 'mauvais')).toBeNull();
    expect(login(db, 'inconnu', 'secret1')).toBeNull();
  });
});

describe('jetons de session', () => {
  it('crée et vérifie un jeton', () => {
    const token = createToken('kristian', SECRET);
    expect(verifyToken(token, SECRET)).toBe('kristian');
  });

  it('rejette un jeton signé avec un autre secret', () => {
    const token = createToken('kristian', SECRET);
    expect(verifyToken(token, 'autre-secret')).toBeNull();
  });

  it('rejette un jeton modifié', () => {
    const token = createToken('kristian', SECRET);
    const [payload] = token.split('.');
    const forged = `${Buffer.from(JSON.stringify({ u: 'admin', exp: Date.now() + 10000 })).toString('base64url')}.faux`;
    expect(verifyToken(forged, SECRET)).toBeNull();
    expect(verifyToken(payload, SECRET)).toBeNull();
    expect(verifyToken('nimportequoi', SECRET)).toBeNull();
  });

  it('rejette un jeton expiré', () => {
    const token = createToken('kristian', SECRET, -1000);
    expect(verifyToken(token, SECRET)).toBeNull();
  });

  it('rejette un jeton signé valide mais au username malveillant (path traversal)', () => {
    // Même correctement signé (secret connu), un « u » hors USERNAME_RE est refusé.
    const payload = Buffer.from(JSON.stringify({ u: '../../app', exp: Date.now() + 10000 })).toString('base64url');
    const sig = createHmac('sha256', SECRET).update(payload).digest('base64url');
    expect(verifyToken(`${payload}.${sig}`, SECRET)).toBeNull();
  });
});

describe('isAdmin (garde du catalogue)', () => {
  it('est vrai uniquement pour le compte ADMIN_USERNAME', () => {
    expect(isAdmin('kristian', 'kristian')).toBe(true);
    expect(isAdmin('kixsou97', 'kristian')).toBe(false);
  });

  it('est faux pour tout le monde si ADMIN_USERNAME est absent (fail-closed)', () => {
    expect(isAdmin('kristian', undefined)).toBe(false);
    expect(isAdmin('kristian', '')).toBe(false);
  });
});

describe('secret en production', () => {
  function withEnv(nodeEnv, secret, fn) {
    const oldNodeEnv = process.env.NODE_ENV;
    const oldSecret = process.env.SESSION_SECRET;
    if (nodeEnv === undefined) delete process.env.NODE_ENV; else process.env.NODE_ENV = nodeEnv;
    if (secret === undefined) delete process.env.SESSION_SECRET; else process.env.SESSION_SECRET = secret;
    try {
      fn();
    } finally {
      if (oldNodeEnv === undefined) delete process.env.NODE_ENV; else process.env.NODE_ENV = oldNodeEnv;
      if (oldSecret === undefined) delete process.env.SESSION_SECRET; else process.env.SESSION_SECRET = oldSecret;
    }
  }

  it('refuse de démarrer sans SESSION_SECRET quand NODE_ENV=production', () => {
    withEnv('production', undefined, () => {
      expect(() => createApp({ memory: true })).toThrow(/SESSION_SECRET/);
    });
  });

  it('démarre avec un secret fourni même en production', () => {
    withEnv('production', 'vrai-secret-prod', () => {
      expect(() => createApp({ memory: true })).not.toThrow();
    });
  });

  it('démarre avec le secret de développement hors production', () => {
    withEnv('test', undefined, () => {
      expect(() => createApp({ memory: true })).not.toThrow();
    });
  });
});
