# ⚙️ Guide de Configuration : Curseur & Performance

## 🎯 Optimisation du Curseur de Suivi du Regard

### Mode de Filtrage

Modifiez `filterMode` dans [AdaptiveReader.tsx](./src/ui/components/AdaptiveReader.tsx) ligne ~480 :

```tsx
<GazeCursor
  isActive={trackingActive}
  sessionId={sessionId}
  filterMode="reading"  // ← Changer ici
/>
```

**Modes disponibles** :

| Mode | Sensibilité | Lissage | Cas d'usage |
|------|-------------|--------|------------|
| `'reading'` | 🔴 Haute (0.7) | Modéré | Suivi de texte (défaut) |
| `'fixation'` | 🟢 Basse (0.3) | Agressif | Analyse de fixations |
| `'standard'` | 🟡 Moyen (0.5) | Équilibré | Général |

### Réglage Fin

Pour un tuning avancé, modifier [GazeFilter.ts](./src/core/eye-tracking/GazeFilter.ts) :

#### Classe `ExponentialSmoother`
```typescript
// Ligne ~65
constructor(alpha: number = 0.35) {
  // Réduire à 0.2 pour plus de lissage
  // Augmenter à 0.5 pour plus de réactivité
  this.alpha = Math.max(0.1, Math.min(0.9, alpha));
}
```

#### Classe `VelocityController`
```typescript
// Ligne ~141
private deadzoneRadius = 8;      // 3-20 pixels (plus petit = plus sensible)
private maxVelocity = 800;       // pixels/sec (limiter les sauts)
```

#### Kalman Filter
```typescript
// Ligne ~30
private Q = { q: 0.1 };  // Bruit de processus (réduire = moins de changement)
private R = { r: 50 };   // Bruit de mesure (augmenter = faire plus confiance à la prédiction)
```

---

## ⏱️ Configuration des Timeouts

### TeacherView : Chargement Élève

Modifiez les timeouts dans [TeacherView.tsx](./src/ui/components/dashboard/TeacherView.tsx) ligne ~350 :

```typescript
// ⏱️ Wrapper pour ajouter timeout à chaque opération
const withTimeout = <T,>(promise: Promise<T>, ms: number = 5000): Promise<T> => {
  return Promise.race([
    promise,
    new Promise<T>((_, reject) =>
      setTimeout(() => reject(new Error('Opération expirée')), ms)
      // ↑ Changer 5000ms ici
    ),
  ]);
};

// Appels
const profile = await withTimeout(profileRepo.findById(studentId), 5000);  // ← Changeable
const stats = await withTimeout(sessionRepo.getStats(studentId), 5000);    // ← Changeable
```

**Recommandations** :

| Opération | Connexion Lente | Connexion Normale | Connexion Rapide |
|-----------|-----------------|-------------------|------------------|
| Profile lookup | 8s | 5s | 3s |
| Stats compute | 10s | 5s | 2s |
| Sessions list | 12s | 7s | 3s |

---

## 🔍 Mode Débugage

### Activer les Logs Détaillés

Modifier [GazeCursor.tsx](./src/ui/components/GazeCursor.tsx) :

```tsx
// Dans handlePosition :
const handlePosition = ... => {
  if (gazeFilterRef.current) {
    const filtered = gazeFilterRef.current.process({ x, y, timestamp });
    
    // 🐛 Débugage
    console.debug('Gaze', {
      raw: { x, y },
      filtered: { x: filtered.x, y: filtered.y },
      confidence: filtered.confidence,
    });
  }
};
```

### Inspecter l'État du Filtre

```typescript
// Dans la console du navigateur
const filter = window.__gazeFilter;  // (si exposé globalement)
console.log(filter.debug());
// Output:
// {
//   filterMode: 'hybrid',
//   kalmanState: { x: 120, y: 300, vx: 5, vy: -2 },
//   recentPointsCount: 8,
// }
```

---

## 🧪 Test de Performance

### Benchmark du Filtre

```typescript
import { GazeFilter, GazeFilterFactory } from './core/eye-tracking/GazeFilter';

// Simuler des données de regard
function benchmarkFilter(filterMode: 'reading' | 'fixation' | 'standard') {
  const filter = filterMode === 'reading'
    ? GazeFilterFactory.forReading()
    : GazeFilterFactory.forFixation();

  const testPoints = generateMockGazeData(1000);  // 1000 points (30s de données)
  const startTime = performance.now();

  for (const point of testPoints) {
    filter.process(point);
  }

  const elapsed = performance.now() - startTime;
  console.log(`${filterMode} : ${elapsed.toFixed(2)}ms pour 1000 points`);
  // Cible : < 5ms par 1000 points (< 0.005ms/point)
}
```

**Output attendu** :
```
reading : 2.34ms pour 1000 points ✅
fixation : 1.85ms pour 1000 points ✅
standard : 2.15ms pour 1000 points ✅
```

---

## 🚨 Troubleshooting

### Symptôme : Curseur trop lisse / lent

**Solution** :
1. Augmenter `setSensitivity()` de 0.3 → 0.7
2. Passer à mode `'reading'` si en `'fixation'`
3. Réduire `alpha` de 0.35 → 0.25 dans ExponentialSmoother

### Symptôme : Curseur saccadé malgré filtrage

**Solution** :
1. Vérifier la qualité de la webcam (résolution, FPS)
2. Augmenter `deadzoneRadius` de 8 → 12 pixels
3. Réduire `maxVelocity` de 800 → 600 px/s (rejette plus de sauts)

### Symptôme : Dashboard bloqué indéfiniment

**Solution** :
1. Vérifier la bande passante (console → Net)
2. Réduire timeouts de 5s → 3s (plus strict)
3. Vérifier logs : `⏱️ Timeout lors du chargement...`

### Symptôme : Retour à l'accueil très lent après session

**Solution** :
1. Vérifier que classification finit en < 10s (logs: "📊 Session classified:")
2. Si > 10s : réduire nombre de sessions en mémoire
3. IndexedDB peut être fragmentée → lancer "Clear browsing data"

---

## 📊 Monitoring & Métriques

### Points clés à surveiller

**Dans la console du navigateur** :

```javascript
// Vérifier les logs d'optimisation
console.log(document.body.innerText.match(/curseur|timeout|erreur/gi));

// Compter les erreurs
const errors = JSON.parse(localStorage.getItem('_logs') || '[]');
console.table(errors.filter(e => e.level === 'error'));

// Chronométrer une opération
console.time('loadStudentDetail');
// ... action ...
console.timeEnd('loadStudentDetail');
// Output: loadStudentDetail: 3.2ms
```

### Rapport de Performance

Générer un rapport avec Web Vitals :

```typescript
// Dans App.tsx
import { getCLS, getFID, getFCP, getLCP, getTTFB } from 'web-vitals';

getCLS(console.log);  // ← Cumulative Layout Shift
getFID(console.log);  // ← First Input Delay
getFCP(console.log);  // ← First Contentful Paint
getLCP(console.log);  // ← Largest Contentful Paint
getTTFB(console.log); // ← Time To First Byte

// Cibles :
// CLS < 0.1 ✅
// FID < 100ms ✅
// FCP < 1.8s ✅
// LCP < 2.5s ✅
```

---

## 📋 Checklist de Déploiement

Avant de déployer en production :

- [ ] Tester curseur sur 3+ navigateurs (Chrome, Firefox, Safari)
- [ ] Vérifier timeouts ne cassent pas le UX normal
- [ ] Benchmark : GazeFilter < 0.5ms par point
- [ ] Stresser la DB : charger 100+ sessions sans timeout
- [ ] Test e2e : Retour à l'accueil works 100% du temps
- [ ] Vérifier console : 0 erreurs non-gérées
- [ ] Analytics : Tracker "page:exit" et "classification:timeout" événements
- [ ] Docs : Mettre à jour guide d'administration

---

## 🔗 Fichiers Modified

- `src/core/eye-tracking/GazeFilter.ts` (NOUVEAU)
- `src/ui/components/GazeCursor.tsx` (modifié)
- `src/ui/hooks/useGazeCursor.ts` (modifié)
- `src/ui/components/dashboard/TeacherView.tsx` (modifié : timeouts)
- `src/ui/pages/Reader.tsx` (modifié : finally block)

---

**Version** : 1.0.0  
**Date** : 16 avril 2026  
**Mainteneur** : GitHub Copilot
