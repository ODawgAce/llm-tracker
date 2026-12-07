# Jenkins z Node.js i gotowym zadaniem "llm-tracker" do pokazu CI/CD.
#   docker compose -f jenkins/docker-compose.yml up --build
FROM node:24-bookworm-slim AS node

FROM jenkins/jenkins:lts-jdk21

USER root
# Node.js i npm z oficjalnego obrazu Node (bez skryptów instalacyjnych z internetu).
COPY --from=node /usr/local/bin/node /usr/local/bin/node
COPY --from=node /usr/local/lib/node_modules /usr/local/lib/node_modules
RUN ln -s ../lib/node_modules/npm/bin/npm-cli.js /usr/local/bin/npm \
    && ln -s ../lib/node_modules/npm/bin/npx-cli.js /usr/local/bin/npx \
    && node -v && npm -v

USER jenkins
COPY plugins.txt /usr/share/jenkins/ref/plugins.txt
RUN jenkins-plugin-cli --plugin-file /usr/share/jenkins/ref/plugins.txt

# Konfiguracja jako kod: użytkownik, poświadczenie npm-token i zadanie pipeline.
COPY casc.yaml /var/jenkins_home/casc.yaml
ENV CASC_JENKINS_CONFIG=/var/jenkins_home/casc.yaml \
    JAVA_OPTS=-Djenkins.install.runSetupWizard=false
