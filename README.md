# EntreDeux

**Apprends l’anglais en flirtant ou en te faisant des amis.**

Application web bilingue (français / anglais) combinant rencontres, traduction contextuelle, lecture vocale, dictée au micro et carnet de vocabulaire personnel.

---

## 1. Déploiement gratuit du serveur web (sans carte bancaire)

Le serveur Express (`server.ts`) héberge les routes sécurisées `/api/*` (traduction, tuteur IA, transcription, TTS) utilisant `GEMINI_API_KEY`.

1. Envoie ce projet sur GitHub via l’onglet **GitHub** de Google AI Studio.
2. Sur [render.com](https://render.com) (plan **Free**, sans carte bancaire), crée un **New → Web Service** relié à ce dépôt :
   - **Build Command** : `npm install && npm run build`
   - **Start Command** : `npm start`
   - **Environment Variables** : ajoute `GEMINI_API_KEY` (clé gratuite Google AI Studio) et `NODE_ENV=production`.
3. Dans **Firebase Console** (`gen-lang-client-0272897351` → *Authentication → Settings → Authorized domains*), ajoute ton domaine Render (ex. `entredeux.onrender.com`).

---

## 2. Générer l’APK Android gratuitement avec GitHub Actions

Le dépôt contient déjà le projet Android **Capacitor** (`android/`) et le workflow `.github/workflows/android-apk.yml`.

### Étapes pour obtenir ton fichier `.apk` :

1. **Configurer l’URL du serveur pour l’APK** :
   - Dans ton dépôt GitHub, va dans **Settings → Secrets and variables → Actions → Variables** (ou **Secrets**), et crée une variable nommée `VITE_API_BASE_URL` contenant l’URL de ton serveur Render (ex. `https://entredeux.onrender.com`).
2. **Lancer le build de l’APK** :
   - Chaque `push` sur `main` lance automatiquement le workflow **Build Android APK** dans l’onglet **Actions** de GitHub (tu peux aussi le déclencher manuellement via **Run workflow** et y saisir l’URL du serveur).
   - Une fois le workflow terminé, télécharge l’artefact **`EntreDeux-debug-apk`** contenant `app-debug.apk`.
3. **Activer Google Sign-In sur l’APK Android dans Firebase** :
   - Ouvre **Firebase Console** → projet `gen-lang-client-0272897351` → **Project settings → Add app → Android**.
   - Package name : `com.entredeux.app`.
   - Ajoute l’empreinte **SHA-1** affichée dans le résumé (*Summary*) du job GitHub Actions.

---

## Développement local

```bash
npm install
cp .env.example .env
# Ajoute GEMINI_API_KEY dans .env
npm run dev
```
