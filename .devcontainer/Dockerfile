# Obraz środowiska programistycznego dla VS Code Dev Containers.
FROM node:24-bookworm

# git jest w obrazie bazowym; dokładamy narzędzia przydatne w terminalu.
RUN apt-get update \
    && apt-get install -y --no-install-recommends less nano jq \
    && rm -rf /var/lib/apt/lists/*

# Folder na wolumen node_modules (devcontainer.json): nowy wolumen przejmuje stąd właściciela "node".
RUN mkdir -p /workspaces/llm-tracker/node_modules && chown -R node:node /workspaces

# Użytkownik "node" (UID 1000) jest w obrazie bazowym; pliki projektu nie będą należeć do roota.
USER node
WORKDIR /workspaces/llm-tracker
