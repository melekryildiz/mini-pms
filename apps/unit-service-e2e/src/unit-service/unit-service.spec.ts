import axios from 'axios';

describe('GET /health', () => {
  it('servisin tüm bağımlılıklarını raporlar', async () => {
    const res = await axios.get('/health');

    expect(res.status).toBe(200);
    expect(res.data).toEqual({
      status: 'ok',
      dependencies: {
        postgres: expect.objectContaining({ status: 'up' }),
        rabbitmq: expect.objectContaining({ status: 'up' }),
        redis: expect.objectContaining({ status: 'up' }),
        neo4j: expect.objectContaining({ status: 'up' }),
      },
    });
  });
});
