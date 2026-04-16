# ⚙️ Paramètres Configurables Clés

## 📍 Localisation des Paramètres

### 🎯 Filtre Kalman (GazeFilter.ts)

**Fichier** : `src/core/eye-tracking/GazeFilter.ts` ligne ~30

```typescript
class KalmanFilter {
  private Q = { q: 0.1 };    // ← Bruit de processus (plus = moins prédictif)
  private R = { r: 50 };     // ← Bruit mesure (plus = moins confiance caméra)
}
```

| Param | Valeur | Range | Effet |
|-------|--------|-------|-------|
| `Q.q` | 0.1 | 0.05 - 0.5 | Moins = plus confiance état précédent |
| `R.r` | 50 | 20 - 100 | Moins = plus confiance à la caméra |

**Ajuste si** : Curseur saute trop (↑ Q) ou trop rigide (↓ Q)

---

### 🎯 Exponential Smoothing (GazeFilter.ts)

**Fichier** : `src/core/eye-tracking/GazeFilter.ts` ligne ~65

```typescript
class ExponentialSmoother {
  constructor(alpha: number = 0.35) {  // ← Facteur de lissage
    this.alpha = Math.max(0.1, Math.min(0.9, alpha));
  }
}
```

| Alpha | Effets | Cas d'usage |
|-------|--------|------------|
| 0.1 - 0.2 | Très lisse, latence +5ms | Fixations stables |
| 0.35 (défaut) | Équilibré | Lecture normale |
| 0.5 - 0.7 | Très réactif, jitter visible | Saccades rapides |

**Commande** : Dans factory
```typescript
const filter = new ExponentialSmoother(0.25);  // Plus lisse
```

---

### 🎯 Deadzone & Velocity (GazeFilter.ts)

**Fichier** : `src/core/eye-tracking/GazeFilter.ts` ligne ~140

```typescript
class VelocityController {
  private deadzoneRadius = 8;    // ← Pixels de tolérance (tremblements)
  private maxVelocity = 800;     // ← px/sec max (sauts)
}
```

| Param | Valeur | Range | Effet |
|-------|--------|-------|-------|
| Deadzone | 8px | 3 - 20 | Moins = plus sensible (plus jitter) |
| MaxVelocity | 800px/s | 300 - 1200 | Moins = rejette plus de sauts |

**Ajuste si** :
- Deadzone trop grand → curseur lent
- MaxVelocity trop bas → sauts normales rejetées

---

### 🎯 Modes de Filtrage (GazeFilterFactory.ts)

**Fichier** : `src/core/eye-tracking/GazeFilter.ts` ligne ~300

```typescript
export const GazeFilterFactory = {
  forReading(): GazeFilter {
    const f = new GazeFilter('hybrid');
    f.setSensitivity(0.7);  // ← Haute réactivité
    return f;
  },
  forFixation(): GazeFilter {
    const f = new GazeFilter('exponential');
    f.setSensitivity(0.3);  // ← Haute fluidité
    return f;
  },
};
```

**Utilisation** : Dans `GazeCursor.tsx`
```tsx
<GazeCursor filterMode="reading" />  // Défaut ✓
```

---

## ⏱️ Timeouts (TeacherView.tsx)

**Fichier** : `src/ui/components/dashboard/TeacherView.tsx` ligne ~350

```typescript
const withTimeout = <T,>(promise: Promise<T>, ms: number = 5000) => {
  return Promise.race([
    promise,
    new Promise<T>((_, reject) =>
      setTimeout(() => reject(new Error('Timeout')), ms)  // ← 5000ms par défaut
    ),
  ]);
};

// Appels
const profile = await withTimeout(profileRepo.findById(studentId), 5000);  // ← Changeable
const stats = await withTimeout(sessionRepo.getStats(studentId), 5000);    // ← Changeable
const sessions = await withTimeout(sessionRepo.findByStudent(studentId), 5000);
```

| Opération | Timeout Par Défaut | Min | Max |
|-----------|-------------------|-----|-----|
| profileRepo | 5s | 2s | 10s |
| sessionRepo | 5s | 3s | 15s |
| statsRepo | 5s | 3s | 20s |

**Pour connexion lente** :
```typescript
// Augmenter de 5s → 8s
const profile = await withTimeout(profileRepo.findById(studentId), 8000);
```

---

## ✨ Classification Timeout (Reader.tsx)

**Fichier** : `src/ui/pages/Reader.tsx` ligne ~200-320

Le timeout de classification est implicite :
- Classification commence après fin session
- Si > 15s : considéré bloqué (mais isClassifying.finally le reset)
- EndScreen affiche "💾 Sauvegarde..." pendant ce temps

**Pour accélérer** : Réduire volume de données
```typescript
// Réduire buffer métrique avant classification
signalsRef.current = signalsRef.current.slice(-100);  // Garder les 100 derniers
```

---

## 🎛️ Preset de Configuration

### Profile : Connexion Rapide
```
Kalman Q = 0.15
Kalman R = 30
Alpha = 0.4
Deadzone = 6px
MaxVelocity = 1000
Timeout = 3s
```

### Profile : Connexion Normale (DÉFAUT)
```
Kalman Q = 0.1
Kalman R = 50
Alpha = 0.35
Deadzone = 8px
MaxVelocity = 800
Timeout = 5s
```

### Profile : Connexion Lente
```
Kalman Q = 0.08
Kalman R = 70
Alpha = 0.25
Deadzone = 12px
MaxVelocity = 600
Timeout = 10s
```

### Profile : Mode Accessibilité (Max Lisse)
```
Kalman Q = 0.05
Kalman R = 100
Alpha = 0.15
Deadzone = 15px
MaxVelocity = 500
Timeout = 15s
```

---

## 🔄 Comment Appliquer un Preset

### Option A : Hardcoder (Moins Flexible)

```typescript
// Dans GazeFilter.ts
class KalmanFilter {
  private Q = { q: 0.15 };  // ← Changé de 0.1
  private R = { r: 30 };    // ← Changé de 50
}
```

Recompiler + vérifier : `npm run type-check`

### Option B : Via Props React (Plus Flexible)

```tsx
// Dans GazeCursor.tsx
interface GazeCursorProps {
  filterMode?: 'reading' | 'fixation' | 'standard' | 'custom';
  customKalmanQ?: number;      // ← NOUVEAU
  customKalmanR?: number;      // ← NOUVEAU
  customAlpha?: number;        // ← NOUVEAU
  customDeadzone?: number;     // ← NOUVEAU
}
```

### Option C : Config File

Créer `src/config/gaze.config.ts` :
```typescript
export const GAZE_CONFIG = {
  reading: {
    kalmanQ: 0.1,
    kalmanR: 50,
    alpha: 0.35,
    deadzone: 8,
    maxVelocity: 800,
  },
  slow: {
    kalmanQ: 0.08,
    kalmanR: 70,
    alpha: 0.25,
    deadzone: 12,
    maxVelocity: 600,
  },
};
```

Puis utiliser :
```typescript
const config = GAZE_CONFIG[selectedProfile];
const filter = new GazeFilter('hybrid');
// Apply config...
```

---

## 🧪 Formule pour Trouver le Bon Réglage

### Pour : "Curseur trop tremblant"
1. ↑ Deadzone (8 → 12)
2. ↓ Alpha (0.35 → 0.25)
3. ↓ Kalman Q (0.1 → 0.05)

### Pour : "Curseur trop lent / lag"
1. ↓ Deadzone (8 → 4)
2. ↑ Alpha (0.35 → 0.5)
3. ↑ Kalman Q (0.1 → 0.2)

### Pour : "Sauts aberrants"
1. ↓ MaxVelocity (800 → 600)
2. ↑ Kalman R (50 → 100)

### Pour : "Dashboard bloqué"
1. ↓ Timeout (5s → 3s)
2. Vérifier bande passante (console Network)

---

## 📊 Monitoring avec Logger

Ajouter des logs pour débugger :

```typescript
// Dans GazeFilter.ts, méthode process()
console.debug('GazeFilter', {
  raw: { x: rawPoint.x, y: rawPoint.y },
  outlier: isOutlier,
  filtered: { x: filtered.x, y: filtered.y },
  confidence: filtered.confidence,
});
```

Puis dans console :
```javascript
// Filtrer les logs
console.log('%cGaze logs only', 'color:cyan');
document.addEventListener('message', (e) => {
  if(e.data.type === 'GazeFilter') {
    console.table(e.data);
  }
});
```

---

## ✅ Checklist Avant Déployement

- [ ] Tester avec curseur réel (pas simulation)
- [ ] Vérifier timeouts OK sur réseau lent (WiFi public)
- [ ] Benchmark : GazeFilter < 1ms CPU par point
- [ ] Browser console : 0 erreurs non-gérées
- [ ] Test e2e complet : 10 sessions sans problème
- [ ] Mobile : Tester sur tablette si applicable

---

**Dernière mise à jour** : 16 avril 2026
