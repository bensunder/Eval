pipeline {
  agent { docker { image 'node:22-bookworm'; args '-u root' } }
  parameters { choice(name: 'CANDIDATE', choices: ['1.5.1', '1.5.0', '1.4.0'], description: 'Release to check') }
  options { timeout(time: 20, unit: 'MINUTES') }
  environment { DATA_DIR = ':memory:' }
  stages {
    stage('Install') { steps { dir('backend') { sh 'npm ci && npx playwright install --with-deps --only-shell chromium' } } }
    stage('Verify') { steps { dir('backend') { sh 'npm run lint && npm run typecheck && npm test' } } }
    stage('Release gate') { steps { dir('backend') { sh 'npm run gate -- --candidate "$CANDIDATE"' } } }
  }
  post { always { junit allowEmptyResults: true, testResults: 'backend/reports/gate.xml' } }
}
