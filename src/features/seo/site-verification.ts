import { cache } from 'react';
import {
  THEME_CACHE_TAG,
  SITE_VERIFICATION_CACHE_TAG,
  fetchSiteTags,
  fetchTheme,
  siteVerificationMetadata,
  type SiteVerificationMetadata,
} from '@roottale/cms-client/server';

/**
 * ROOT-ADMIN 설정 → 연동에서 저장한 검색엔진 소유 확인 코드와 GTM.
 * 소유 확인은 전용 캐시로, 추적 설정은 기존 theme 캐시로 조회한다.
 */
const THEME_REVALIDATE_SECONDS = 3600;

/**
 * 조회 실패 때만 쓰는 마지막 확인 값. 소유 확인이 일시 장애로 끊기지 않게 두며,
 * 정상 조회에서 코드가 비어 있으면 관리자 설정을 따라 태그를 내지 않는다.
 */
const FALLBACK_VERIFICATION: SiteVerificationMetadata = {
  google: ['wqorcvLgTNUDn2rwq8W3CwcDf-nYDDy1M5EGqf0GJAQ'],
  other: { 'naver-site-verification': ['1a28adccd316a7a4418eeada6e3c2528fe7813ff'] },
};
/** 같은 이유로 조회 실패 때만 쓰는 기존 운영 GTM. */
const FALLBACK_GOOGLE_TAG_MANAGER_ID = 'GTM-T7TXDQ88';

type SiteIntegrations = {
  googleTagManagerId?: string;
};

/** 공개 화면의 GTM 조회·실패 시 대체값은 기존 동작을 유지한다. */
export const loadSiteIntegrations = cache(async (): Promise<SiteIntegrations> => {
  const apiKey = process.env.ROOTTALE_API_KEY?.trim();
  if (!apiKey || apiKey === 'local_unconfigured') return {};
  try {
    const theme = await fetchTheme({
      apiKey,
      baseUrl: process.env.ROOTTALE_API_BASE?.trim() || 'https://api.roottale.com',
      siteId: process.env.NEXT_PUBLIC_ROOTTALE_SITE_ID?.trim() || undefined,
      tags: [THEME_CACHE_TAG],
      revalidate: THEME_REVALIDATE_SECONDS,
    });
    return {
      googleTagManagerId: theme.siteTracking?.googleTagManagerId,
    };
  } catch {
    console.warn('GTM을 불러오지 못해 마지막 확인 값을 사용합니다.');
    return { googleTagManagerId: FALLBACK_GOOGLE_TAG_MANAGER_ID };
  }
});

/** head와 robots가 동일한 설정·캐시 태그를 사용한다. 실패 처리는 호출자가 결정한다. */
export const loadSiteVerificationSettings = cache(async () => {
  const apiKey = process.env.ROOTTALE_API_KEY?.trim();
  if (!apiKey || apiKey === 'local_unconfigured') return undefined;
  const tags = await fetchSiteTags({
    apiKey,
    baseUrl: process.env.ROOTTALE_API_BASE?.trim() || 'https://api.roottale.com',
    siteId: process.env.NEXT_PUBLIC_ROOTTALE_SITE_ID?.trim() || undefined,
    area: 'verification',
    tags: [SITE_VERIFICATION_CACHE_TAG],
    revalidate: THEME_REVALIDATE_SECONDS,
  });
  return tags.siteVerification;
});

export async function loadSiteVerification(): Promise<SiteVerificationMetadata | undefined> {
  const apiKey = process.env.ROOTTALE_API_KEY?.trim();
  if (!apiKey || apiKey === 'local_unconfigured') return FALLBACK_VERIFICATION;
  try {
    return siteVerificationMetadata(await loadSiteVerificationSettings());
  } catch {
    console.warn('검색엔진 소유 확인 코드를 불러오지 못해 마지막 확인 값을 사용합니다.');
    return FALLBACK_VERIFICATION;
  }
}
