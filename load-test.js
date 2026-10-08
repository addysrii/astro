// load-test.js
import http from 'k6/http';
import { check, sleep } from 'k6';

export const options = {
    stages: [
        { duration: '1m', target: 200 },   // Ramp up to 200 users over 1 min
        { duration: '3m', target: 1000 },  // Ramp up to 1000 concurrent users
        { duration: '5m', target: 1000 },  // Stay at 1000 concurrent users for 5 mins
        { duration: '1m', target: 0 },     // Ramp down
    ],
    thresholds: {
        http_req_duration: ['p(95)<1000'], // 95% of requests must complete under 1s
        http_req_failed: ['rate<0.02'],    // Error rate must be under 2%
    },
};

const BASE_URL = __ENV.BASE_URL || 'http://localhost:4000';
const TEST_TOKEN = __ENV.TEST_TOKEN || 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpZCI6IjZhODY4YTJiNjkzNWVhM2RkZmUwZmEyMSIsImlhdCI6MTc5MTQzODYyMywiZXhwIjoxNzk0MDMwNjIzfQ.mWFdK24Je2Mey4jqzOhZKfd43BTIKa-RkaNNZ0FUsI4';

export default function () {
    const headers = {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${TEST_TOKEN}`,
        'Accept-Encoding': 'gzip',
    };

    // 1. Simulate fetching matches/discovery feed (recommendations)
    const resCards = http.get(`${BASE_URL}/api/matches/recommendations`, { headers });
    check(resCards, {
        'feed loaded 200': (r) => r.status === 200,
    });

    sleep(Math.random() * 2 + 1); // User scrolls for 1-3 seconds

    // 2. Simulate swiping/liking an actual card from the feed
    let targetUserId = '6a868a2b6935ea3ddfe0fa21';
    try {
        const cards = JSON.parse(resCards.body);
        if (Array.isArray(cards) && cards.length > 0) {
            const randIdx = Math.floor(Math.random() * cards.length);
            targetUserId = cards[randIdx]?.user?._id || targetUserId;
        }
    } catch (_) {}

    const payload = JSON.stringify({ targetUserId });
    const resLike = http.post(`${BASE_URL}/api/matches/like`, payload, { headers });
    check(resLike, {
        'swipe success': (r) => r.status === 200 || r.status === 201,
    });

    sleep(1);
}
