# Publikacja w npm (spotkanie 6)

Pakiet: `@wsobanska/llm-tracker` (zakres `@wsobanska` = konto npm `wsobanska`).
Nazwa `llm-tracker` bez zakresu jest już zajęta w npm.

## Ręcznie (pierwsza publikacja)

1. Załóż konto na [npmjs.com](https://www.npmjs.com/signup) z nazwą użytkownika `wsobanska`
   (inna nazwa = zmień `name` w `package.json` na `@twoja-nazwa/llm-tracker`).
2. Zaloguj się w terminalu:

   ```bash
   npm login
   ```

3. Sprawdź, co trafi do pakietu (bez wysyłania):

   ```bash
   npm publish --dry-run
   ```

4. Opublikuj. `prepublishOnly` najpierw uruchomi typecheck, testy z pokryciem i build:

   ```bash
   npm publish
   ```

5. Sprawdź: https://www.npmjs.com/package/@wsobanska/llm-tracker i w innym folderze
   `npm install @wsobanska/llm-tracker`.

## Kolejne wersje

```bash
npm version patch   # 1.0.0 → 1.0.1 (minor: nowe funkcje, major: zmiany niezgodne wstecz)
git push --follow-tags
npm publish
```

Każdą wersję opisz w `CHANGELOG.md`.

## Z Jenkinsa

1. Na npmjs.com: **Access Tokens → Generate New Token → Automation**.
2. Wpisz token do `jenkins/.env` (`NPM_TOKEN=...`) i uruchom Jenkinsa ponownie
   (`docker compose -f jenkins/docker-compose.yml up -d`).
3. W zadaniu `llm-tracker`: **Build with Parameters → PUBLISH** zaznaczone.
   Etap „Publikacja w npm” pomija publikację, jeśli ta wersja już jest w npm.
