'use client';

import { usePathname } from 'next/navigation';
import type { ReactNode } from 'react';

export function PublicHeadChrome({ children }: { children: ReactNode }) {
  return usePathname()?.startsWith('/preview/content/') ? null : children;
}

export function PublicBodyChrome({
  previewChildren,
  publicChildren,
}: {
  previewChildren: ReactNode;
  publicChildren: ReactNode;
}) {
  return usePathname()?.startsWith('/preview/content/') ? previewChildren : publicChildren;
}
