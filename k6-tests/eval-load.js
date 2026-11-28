
import http from 'k6/http';
import { check, sleep } from 'k6';
import { Trend } from 'k6/metrics';

const BASE_URL = __ENV.BASE_URL || 'http://localhost:8000';

const statsDuration = new Trend('stats_duration');
const searchDuration = new Trend('search_duration');
const subscribersDuration = new Trend('subscribers_duration');

export const options = {
  stages: [
    { duration: '30s', target: 25 },
    { duration: '30s', target: 50 },
    { duration: '30s', target: 100 },
    { duration: '30s', target: 150 },
    { duration: '2m', target: 200 },
    { duration: '30s', target: 0 },
  ],

  noCookiesReset: true,

  thresholds: {
    http_req_failed: ['rate<0.05'],
    checks: ['rate>0.95'],
    http_req_duration: ['p(95)<3000'],
    stats_duration: ['p(95)<3000'],
    search_duration: ['p(95)<3000'],
    subscribers_duration: ['p(95)<3000'],
  },
};

let authenticated = false;

export default function () {
  // Authentification une seule fois par utilisateur virtuel
  if (!authenticated) {
    const login = http.post(
      `${BASE_URL}/api/auth/login`,
      JSON.stringify({
        username: __ENV.K6_USERNAME,
        password: __ENV.K6_PASSWORD,
      }),
      {
        headers: { 'Content-Type': 'application/json' },
        tags: { endpoint: 'login' },
      }
    );

    const loginOK = check(login, {
      'Connexion réussie': (r) => r.status === 200,
      'Cookie de session reçu': (r) =>
        !!r.cookies.epeor_session?.length,
    });

    if (!loginOK) {
      sleep(2);
      return;
    }

    // k6 conserve automatiquement le cookie dans son cookie jar.
    authenticated = true;
  }

  // 1. Statistiques
  let response = http.get(`${BASE_URL}/stats`, {
    tags: { endpoint: 'stats' },
  });
  statsDuration.add(response.timings.duration);

  check(response, {
    'Stats accessibles': (r) => r.status === 200,
  });

  sleep(1);

  // 2. Recherche d'abonnés
  const query = encodeURIComponent(__ENV.SEARCH_QUERY || 'test');

  response = http.get(`${BASE_URL}/search?query=${query}`, {
    tags: { endpoint: 'search' },
  });
  searchDuration.add(response.timings.duration);

  check(response, {
    'Recherche accessible': (r) => r.status === 200,
  });

  sleep(1);

  // 3. Liste des abonnés
  response = http.get(`${BASE_URL}/subscribers?typabon=__EMPTY__`, {
    tags: { endpoint: 'subscribers' },
  });
  subscribersDuration.add(response.timings.duration);

  check(response, {
    'Liste des abonnés accessible': (r) =>
      r.status === 200 && Array.isArray(r.json()),
  });

  sleep(2);
}
