import { useEffect, useState } from 'react';

export type AvatarCategory = 'boys' | 'girls' | 'animals' | 'other';

export interface IllustratedAvatarItem {
  id: string;
  label: string;
  category: AvatarCategory;
  src: string;
}

export const ILLUSTRATED_AVATARS: ReadonlyArray<IllustratedAvatarItem> = [
  // Persons (Boys / Men)
  {
    id: 'boy-glasses',
    label: 'Scholar',
    category: 'boys',
    src: '/src/assets/images/avatar_boy_glasses_1797708321273.jpg',
  },
  {
    id: 'boy-hoodie',
    label: 'Coder',
    category: 'boys',
    src: '/src/assets/images/avatar_boy_hoodie_1797708321850.jpg',
  },
  {
    id: 'boy-curly',
    label: 'Creator',
    category: 'boys',
    src: '/src/assets/images/avatar_boy_curly_1797708324155.jpg',
  },
  {
    id: 'boy-cap',
    label: 'Explorer',
    category: 'boys',
    src: '/src/assets/images/avatar_boy_cap_1797708322940.jpg',
  },

  // Girls / Women
  {
    id: 'girl-ponytail',
    label: 'Lead',
    category: 'girls',
    src: '/src/assets/images/avatar_girl_ponytail_1797708323120.jpg',
  },
  {
    id: 'girl-bob',
    label: 'Architect',
    category: 'girls',
    src: '/src/assets/images/avatar_girl_bob_1797708335888.jpg',
  },
  {
    id: 'girl-bun',
    label: 'Designer',
    category: 'girls',
    src: '/src/assets/images/avatar_girl_bun_1797708337545.jpg',
  },
  {
    id: 'girl-waves',
    label: 'Maker',
    category: 'girls',
    src: '/src/assets/images/avatar_girl_waves_1797708338928.jpg',
  },

  // Animals
  {
    id: 'animal-cat',
    label: 'Cool Cat',
    category: 'animals',
    src: '/src/assets/images/avatar_animal_cat_1797708339017.jpg',
  },
  {
    id: 'animal-shiba',
    label: 'Shiba',
    category: 'animals',
    src: '/src/assets/images/avatar_animal_shiba_1797708338309.jpg',
  },
  {
    id: 'animal-panda',
    label: 'Panda',
    category: 'animals',
    src: '/src/assets/images/avatar_animal_panda_1797708357122.jpg',
  },
  {
    id: 'animal-owl',
    label: 'Owl',
    category: 'animals',
    src: '/src/assets/images/avatar_animal_owl_1797708354489.jpg',
  },

  // Other
  {
    id: 'other-robot',
    label: 'Desk Bot',
    category: 'other',
    src: '/src/assets/images/avatar_other_robot_1797708355471.jpg',
  },
  {
    id: 'other-astronaut',
    label: 'Astro',
    category: 'other',
    src: '/src/assets/images/avatar_other_astronaut_1797708358243.jpg',
  },
];

const AVATAR_MAP = new Map<string, IllustratedAvatarItem>(
  ILLUSTRATED_AVATARS.map((item) => [item.id, item])
);

const AVATAR_CACHE = new Map<string, string>();
export const AVATAR_CHANGE_EVENT = 'quickclip-avatar-change';

export function getAvatarById(avatarId: string): IllustratedAvatarItem {
  return AVATAR_MAP.get(avatarId) ?? ILLUSTRATED_AVATARS[0];
}

export function getDefaultAvatarIdForZprn(zprn: string): string {
  const clean = (zprn || '').trim().toUpperCase();
  if (!clean) return ILLUSTRATED_AVATARS[0].id;
  let hash = 0;
  for (let i = 0; i < clean.length; i += 1) {
    hash = (hash * 31 + clean.charCodeAt(i)) >>> 0;
  }
  return ILLUSTRATED_AVATARS[hash % ILLUSTRATED_AVATARS.length].id;
}

export function loadSavedAvatarId(zprn: string): string {
  const normalized = (zprn || '').trim().toUpperCase();
  const cached = AVATAR_CACHE.get(normalized);
  if (cached && AVATAR_MAP.has(cached)) {
    return cached;
  }
  return getDefaultAvatarIdForZprn(normalized);
}

function dispatchAvatarChange(zprn: string, avatarId: string): void {
  try {
    window.dispatchEvent(
      new CustomEvent(AVATAR_CHANGE_EVENT, {
        detail: { zprn, avatarId },
      })
    );
  } catch {
    // ignore event errors
  }
}

export function saveAvatarId(zprn: string, avatarId: string): void {
  const normalized = (zprn || '').trim().toUpperCase();
  if (!normalized || !AVATAR_MAP.has(avatarId)) return;
  AVATAR_CACHE.set(normalized, avatarId);
  dispatchAvatarChange(normalized, avatarId);
}

export function hydrateUserAvatar(zprn: string, avatarId: string): void {
  const normalized = (zprn || '').trim().toUpperCase();
  if (!normalized || !AVATAR_MAP.has(avatarId)) return;
  AVATAR_CACHE.set(normalized, avatarId);
  dispatchAvatarChange(normalized, avatarId);
}

export function useStudentAvatar(zprn: string): IllustratedAvatarItem {
  const normalized = (zprn || '').trim().toUpperCase();
  const [avatarId, setAvatarId] = useState(() => loadSavedAvatarId(normalized));

  useEffect(() => {
    setAvatarId(loadSavedAvatarId(normalized));

    function handleCustomEvent(event: Event) {
      const detail = (event as CustomEvent<{ zprn?: string; avatarId?: string }>).detail;
      if (!detail || detail.zprn === normalized) {
        setAvatarId(
          detail?.avatarId && AVATAR_MAP.has(detail.avatarId)
            ? detail.avatarId
            : loadSavedAvatarId(normalized)
        );
      }
    }

    window.addEventListener(AVATAR_CHANGE_EVENT, handleCustomEvent);
    return () => {
      window.removeEventListener(AVATAR_CHANGE_EVENT, handleCustomEvent);
    };
  }, [normalized]);

  return getAvatarById(avatarId);
}

export function IllustratedAvatar({
  avatarId,
  className = 'size-full',
}: {
  avatarId: string;
  className?: string;
}) {
  const item = getAvatarById(avatarId);
  return (
    <img
      src={item.src}
      alt={item.label}
      decoding="async"
      draggable={false}
      className={`${className} object-cover object-center select-none`}
    />
  );
}
