# Obraz do uruchamiania testów, budowania i pokazu w kontenerze.
#   docker compose run --rm test     testy z pokryciem
#   docker compose run --rm pokaz    pokaz krok po kroku
#   docker compose run --rm czat     czat z wyborem dostawcy
FROM node:24-bookworm-slim

WORKDIR /app
ENV CI=true

# Najpierw tylko manifesty: warstwa z zależnościami jest odtwarzana tylko po ich zmianie.
COPY package.json package-lock.json ./
RUN npm ci --ignore-scripts

COPY . .
RUN npm run build && chown -R node:node /app

USER node
CMD ["npm", "run", "test:coverage"]
