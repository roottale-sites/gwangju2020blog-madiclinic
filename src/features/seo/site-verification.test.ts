import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { loadSiteIntegrations, loadSiteVerification } from './site-verification';

const fetchMock = vi.fn();

beforeEach(() => {
  vi.stubEnv('ROOTTALE_API_KEY', 'fixture-key');
  vi.stubEnv('ROOTTALE_API_BASE', 'https://cms.example.test');
  vi.stubEnv('NEXT_PUBLIC_ROOTTALE_SITE_ID', 'fixture-site');
  vi.stubGlobal('fetch', fetchMock);
  fetchMock.mockReset();
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); vi.restoreAllMocks(); });

test('추적 설정은 기존 theme에서 읽고 웹훅 태그를 유지한다', async () => {
  fetchMock.mockResolvedValue(Response.json({
    siteVerification: { google: ['google-fixture'], naver: ['naver-fixture'] },
    siteTracking: { googleTagManagerId: 'GTM-TEST1234' },
  }));
  expect(await loadSiteIntegrations()).toEqual({
    googleTagManagerId: 'GTM-TEST1234',
  });
  expect(fetchMock).toHaveBeenCalledTimes(1);
  expect(fetchMock.mock.calls[0]?.[0]).toBe('https://cms.example.test/v1/cms/public/theme?site_id=fixture-site');
  expect(fetchMock.mock.calls[0]?.[1]).toMatchObject({
    next: { tags: ['rt-theme'], revalidate: 3600 }, signal: expect.any(AbortSignal),
  });
});

test.each([{}, { siteVerification: {}, siteTracking: { googleTagManagerId: '' } }])(
  '정상 조회의 빈 설정은 과거 코드로 대체하지 않는다: %j', async (theme) => {
    fetchMock.mockImplementation(async () => Response.json(theme));
    const integrations = await loadSiteIntegrations();
    expect(integrations.googleTagManagerId || undefined).toBeUndefined();
    expect(await loadSiteVerification()).toBeUndefined();
  },
);

test.each(['', 'local_unconfigured'])('키 미설정(%s)은 조회 없이 소유 확인 대체값만 반환한다', async (key) => {
  vi.stubEnv('ROOTTALE_API_KEY', key);
  const integrations = await loadSiteIntegrations();
  expect((await loadSiteVerification())?.google).toHaveLength(1);
  expect((await loadSiteVerification())?.other?.['naver-site-verification']).toHaveLength(1);
  expect(integrations.googleTagManagerId).toBeUndefined();
  expect(fetchMock).not.toHaveBeenCalled();
});

test.each(['network', 'http', 'invalid-json'])('확인 코드·theme 조회 실패(%s)는 마지막 확인 값을 쓰고 비밀값을 기록하지 않는다', async (failure) => {
  if (failure === 'network') fetchMock.mockRejectedValue(new Error('fixture-secret'));
  else fetchMock.mockResolvedValue(new Response('fixture-secret', { status: failure === 'http' ? 503 : 200 }));
  const integrations = await loadSiteIntegrations();
  expect((await loadSiteVerification())?.google).toHaveLength(1);
  expect(integrations.googleTagManagerId).toBe('GTM-T7TXDQ88');
  expect(JSON.stringify(vi.mocked(console.warn).mock.calls)).not.toContain('fixture-secret');
});

test('소유 확인 전용 API에서 Google·네이버·Bing 메타데이터를 읽는다', async () => {
  fetchMock.mockResolvedValue(Response.json({ siteVerification: {
    google: ['google-test'], naver: ['naver-test'], bing: ['bing-test'],
  } }));
  expect(await loadSiteVerification()).toEqual({ google: ['google-test'], other: {
    'naver-site-verification': ['naver-test'], 'msvalidate.01': ['bing-test'],
  } });
  expect(fetchMock.mock.calls[0]?.[0]).toBe('https://cms.example.test/v1/cms/public/site-tags/verification?site_id=fixture-site');
  expect(fetchMock.mock.calls[0]?.[1]).toMatchObject({ next: { tags: ['rt-site-verification'], revalidate: 3600 } });
});

test('theme 장애 중에도 확인 전용 API가 정상이면 최신 메타데이터를 유지한다', async () => {
  fetchMock.mockImplementation(async (url: string) => {
    if (url.includes('/theme')) throw new Error('fixture-secret');
    return Response.json({ siteVerification: { bing: ['bing-test'] } });
  });
  expect((await loadSiteIntegrations()).googleTagManagerId).toBe('GTM-T7TXDQ88');
  expect(await loadSiteVerification()).toEqual({ other: { 'msvalidate.01': ['bing-test'] } });
});
