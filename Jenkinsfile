// Pipeline CI/CD dla llm-tracker.
// CI: instalacja, sprawdzenie typów, testy z pokryciem, build, próbne uruchomienie, pakiet.
// CD: publikacja w npm, gdy zadanie uruchomiono z parametrem PUBLISH=true.
pipeline {
  agent any

  parameters {
    booleanParam(name: 'PUBLISH', defaultValue: false, description: 'Opublikuj pakiet w npm (wymaga poświadczenia npm-token)')
  }

  options {
    timestamps()
    timeout(time: 20, unit: 'MINUTES')
    buildDiscarder(logRotator(numToKeepStr: '20'))
    disableConcurrentBuilds()
  }

  environment {
    CI = 'true'
    NO_COLOR = '1'
  }

  stages {
    stage('Środowisko') {
      steps {
        sh 'node -v && npm -v'
      }
    }

    stage('Instalacja') {
      steps {
        sh 'npm ci'
      }
    }

    stage('Typy') {
      steps {
        sh 'npm run typecheck'
      }
    }

    stage('Testy i pokrycie') {
      steps {
        sh 'npx vitest run --coverage --reporter=default --reporter=junit --outputFile.junit=reports/junit.xml'
      }
      post {
        always {
          junit allowEmptyResults: true, testResults: 'reports/junit.xml'
          recordCoverage(tools: [[parser: 'COBERTURA', pattern: 'coverage/cobertura-coverage.xml']],
                         sourceCodeRetention: 'NEVER')
        }
      }
    }

    stage('Build') {
      steps {
        sh 'npm run build'
      }
    }

    stage('Próbne uruchomienie') {
      steps {
        sh 'node examples/demo.mjs'
        sh 'node examples/pokaz.mjs --bez-pauz --szybko'
        sh "printf 'Czym jest token?\\n/dostawca 2\\nIle to kosztuje?\\n/porownaj\\n/koniec\\n' | node examples/czat.mjs --szybko"
      }
    }

    stage('Pakiet') {
      steps {
        sh 'npm pack'
        archiveArtifacts artifacts: '*.tgz', fingerprint: true
      }
    }

    stage('Publikacja w npm') {
      when {
        expression { return params.PUBLISH }
      }
      steps {
        withCredentials([string(credentialsId: 'npm-token', variable: 'NPM_TOKEN')]) {
          sh '''
            set -e
            NAME=$(node -p "require('./package.json').name")
            VERSION=$(node -p "require('./package.json').version")
            if npm view "$NAME@$VERSION" version >/dev/null 2>&1; then
              echo "Wersja $NAME@$VERSION jest już w npm: pomijam publikację. Podnieś wersję (npm version patch)."
              exit 0
            fi
            # Token trafia do .npmrc jako odwołanie do zmiennej, nie jako tekst.
            echo '//registry.npmjs.org/:_authToken=${NPM_TOKEN}' > .npmrc
            npm publish --access public
          '''
        }
      }
      post {
        always {
          sh 'rm -f .npmrc'
        }
      }
    }
  }

  post {
    always {
      archiveArtifacts artifacts: 'coverage/**', allowEmptyArchive: true
    }
  }
}
