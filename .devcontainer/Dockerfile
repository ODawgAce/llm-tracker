# Obraz środowiska programistycznego dla VS Code Dev Containers.
FROM node:24-bookworm

# git jest w obrazie bazowym; dokładamy narzędzia przydatne w terminalu.
RUN apt-get update \
    && apt-get install -y --no-install-recommends less nano jq \
    && rm -rf /var/lib/apt/lists/*

# Użytkownik "node" (UID 1000) jest w obrazie bazowym; pliki projektu nie będą należeć do roota.
USER node
WORKDIR /workspaces/llm-tracker
