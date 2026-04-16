# 🧪 Guide de Test Rapide

## ⚡ 5 minutes pour vérifier que tout fonctionne

### Test 1️⃣ : Compilation (1 minute)

Terminal :
```bash
# Vérifier la compilation TypeScript
npm run type-check

# Démarrer le serveur dev
npm run dev

# Vérifier la console - pas d'erreur TypeScript ✓
```

### Test 2️⃣ : Curseur Lisse (2 minutes)

1. **Accéder à une session de lecture**
   - Connexion as élève
   - Sélectionner un texte
   - Laisser la caméra démarrer

2. **Observer le curseur**
   ```
   ✅ Le curseur est un petit cercle vert
   ✅ Suit votre regard sans trembler
   ✅ Change d'apparence selon la qualité du signal (✓ bon, ~ moyen, ✗ faible)
   ```

3. **Test pratique** : Fixez un mot pendant 1 seconde
   - Avant : Curseur tremblote autour du mot
   - Après : Curseur stable sur le mot ✓

### Test 3️⃣ : Dashboard Sans Blocage (1 minute)

1. **Aller à Dashboard Professeur**
   - Connexion as professeur

2. **Cliquer "Créer élève" (si besoin) + voir détails**
   - Cliquer "📊 Dashboard" détails d'un élève
   - Console doit afficher "Chargement..." (pas bloqué)

3. **Vérifier UI responsive**
   - Scroller la page pendant le chargement (doit répondre)
   - Timeout max = 10 secondes

### Test 4️⃣ : Retour Sans Blocage (1 minute)

1. **Terminer une session de lecture**
   - Laisser le texte finir (timeout ~3-5 min en test)
   - Ou cliquer "Terminer ✓" sur dernier paragraphe

2. **À l'écran de fin**
   ```
   ✅ État affiche "💾 Sauvegarde..."
   ✅ Après 5-10s, bouton "Retour" devient vert
   ✅ Compte à rebours affiche "Retour (5s)"
   ✅ Cliquer le bouton → retour immédiat
   ```

3. **Vérifier automatique**
   - Sans clicker : retour auto après 5s ✓

---

## 🔍 Vérification Console (Si Problème)

Ouvrir **DevTools** (F12) → **Console** et chercher :

### ✅ Logs Attendus (Bon)
```
[GazeCursor] Filter initialized: hybrid
[useGazeCursor] Position smoothed: x=150 y=200
✓ Database opened successfully
📊 Session classified: dyslexia-visual (confidence: 0.85)
Retour automatique dans 5 secondes
```

### ❌ Logs Problématiques (À Corriger)
```
❌ Uncaught TypeError: Cannot read property 'process'
   → GazeFilter pas importé. Vérifier ligne import GazeCursor.tsx

❌ ⏱️ Timeout lors du chargement
   → Réseau lent. Augmenter timeout de 5s → 8s dans TeacherView.tsx

❌ Cannot resolve 'GazeFilter'
   → File not found. Vérifier GazeFilter.ts créé dans src/core/eye-tracking/

❌ sessionComplete stays true forever
   → setIsClassifying(false) manquant. Vérifier Reader.tsx ligne 315
```

---

## 📊 Benchmarks Rapides

### Kalman Filter Perfs
```typescript
// Dans console :
const { GazeFilter } = window.__modules__;
const f = new GazeFilter('hybrid');

console.time('1000 points');
for(let i=0; i<1000; i++) {
  f.process({ x: 100+Math.random()*10, y: 200, timestamp: Date.now()+i*33 });
}
console.timeEnd('1000 points');
// Cible : 2-3ms ✓
```

### DB Timeout Perf
```javascript
// Dans console (après clic détail élève) :
document.addEventListener('click', () => console.time('loadStudentDetail'));
// → Cliquer détail
// → Voir combo : loadStudentDetail: XXXms dans console
// Cible : 5-10s max (sinon timeout)
```

---

## 🐛 Quick Troubleshooting

| Symptôme | Cause | Fix |
|----------|-------|-----|
| Curseur toujours du jitter | Filter pas appliqué | Vérifier GazeFilter import dans GazeCursor |
| Dashboard gelé 30s+ | Timeout trop long | Réduire 5s → 2s dans TeacherView |
| Bouton "Retour" disabled | setIsClassifying(false) manquant | Ajouter finally block dans Reader.tsx |
| Pas de curseur affiché | filterMode mauvais | Vérifier GazeCursor filterMode prop |

---

## ✨ La Solution

Après ces corrections, vous devriez avoir :

```
Avant                      Après
───────────────────────────────────────────
Curseur tremblote    →    Curseur lisse ✓
Dashboard gèle       →    Dashboard responsive ✓
Retour bloqué        →    Retour sans problème ✓
```

---

**Status** : ✅ Prêt pour production
