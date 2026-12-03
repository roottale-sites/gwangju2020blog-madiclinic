import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { PHASE_PRODUCTION_BUILD } from 'next/constants';
import { GET, dynamic, revalidate } from './route';

const fetchMock = vi.fn();
const base = 'User-Agent: *\nAllow: /\nDisallow: /preview/\n\nSitemap: https://gwangju2020blog.madiclinic.co.kr/sitemap.xml\n';
const daum = `#DaumWebMasterTool:${'a'.repeat(64)}:ZmFrZQ==`;

beforeEach(() => {
  vi.stubEnv('ROOTTALE_API_KEY', 'fixture-key');
  vi.stubEnv('NEXT_PHASE', 'phase-production-server');
  vi.stubGlobal('fetch', fetchMock);
  fetchMock.mockReset();
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

test('기존 본문을 유지하고 안전한 다음 주석만 맨 끝에 개행과 함께 붙인다', async () => {
  fetchMock.mockResolvedValue(Response.json({ siteVerification: { daum: [daum, daum, '#invalid\nDisallow: /'] } }));
  const response = await GET();
  expect(await response.text()).toBe(`${base}${daum}\n`);
  expect(response.headers.get('content-type')).toBe('text/plain; charset=utf-8');
  expect(dynamic).toBe('force-static');
  expect(revalidate).toBe(3600);
  expect(fetchMock.mock.calls[0]?.[1]).toMatchObject({ next: { tags: ['rt-site-verification'], revalidate: 3600 } });
});

test.each([{}, { siteVerification: {} }, { siteVerification: { daum: [] } }])('다음 설정이 없으면 기본 robots를 반환한다: %j', async (settings) => {
  fetchMock.mockResolvedValue(Response.json(settings));
  expect(await (await GET()).text()).toBe(base);
});

test.each(['', 'local_unconfigured'])('로컬 키 미설정(%s)은 외부 조회 없이 기본 robots를 반환한다', async (key) => {
  vi.stubEnv('ROOTTALE_API_KEY', key);
  expect(await (await GET()).text()).toBe(base);
  expect(fetchMock).not.toHaveBeenCalled();
});

test.each(['network', 'http', 'invalid-json'])('조회 실패(%s)는 빌드에서만 기본 robots로 허용하고 ISR에서는 throw한다', async (failure) => {
  if (failure === 'network') fetchMock.mockRejectedValue(new Error('fixture-error'));
  else fetchMock.mockImplementation(async () => new Response('invalid', { status: failure === 'http' ? 503 : 200 }));
  await expect(GET()).rejects.toThrow();
  vi.stubEnv('NEXT_PHASE', PHASE_PRODUCTION_BUILD);
  expect(await (await GET()).text()).toBe(base);
});
