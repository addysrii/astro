import http from 'k6/http';
import { check, sleep } from 'k6';

export const options = {
    stages: [
        { duration: '10s', target: 200 },
        { duration: '20s', target: 500 },
        { duration: '5s', target: 0 },
    ],
    thresholds: {
        http_req_duration: ['p(95)<1000'],
        http_req_failed: ['rate<0.01'],
    },
};

const BASE_URL = 'http://localhost:4000';
const TEST_TOKEN = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpZCI6IjZhODY4YTJiNjkzNWVhM2RkZmUwZmEyMSIsImlhdCI6MTc5MTQzODYyMywiZXhwIjoxNzk0MDMwNjIzfQ.mWFdK24Je2Mey4jqzOhZKfd43BTIKa-RkaNNZ0FUsI4';

export default function () {
    const headers = {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${TEST_TOKEN}`,
        'Accept-Encoding': 'gzip',
    };

    const resCards = http.get(`${BASE_URL}/api/matches/recommendations`, { headers });
    check(resCards, {
        'feed loaded 200': (r) => r.status === 200,
    });

    sleep(0.5);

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
        'swipe ok': (r) => r.status === 200 || r.status === 201,
    });

    sleep(0.5);
}
