// Métadonnées partagées (serveur + navigateur) de l'onglet « Opportunités de missions ».

export const CATEGORIES = [
  { key: 'copywriting', label: 'Copywriting & rédaction', short: 'Rédaction' },
  { key: 'site_web', label: 'Création de site web', short: 'Site web' },
  { key: 'visuels', label: 'Visuels & design', short: 'Visuels' },
  { key: 'video', label: 'Vidéo & vidéo IA', short: 'Vidéo' },
  { key: 'reseaux_sociaux', label: 'Réseaux sociaux', short: 'Réseaux sociaux' },
  { key: 'marketing', label: 'Marketing & publicité', short: 'Marketing' },
  { key: 'autres', label: 'Autres missions', short: 'Autres' },
] as const;

export type CategoryKey = (typeof CATEGORIES)[number]['key'];
export const CATEGORY_KEYS = CATEGORIES.map((c) => c.key) as CategoryKey[];

export const SOURCES: Record<string, { label: string; site: string }> = {
  codeur: { label: 'Codeur.com', site: 'https://www.codeur.com' },
  freelancer: { label: 'Freelancer.com', site: 'https://www.freelancer.com' },
  remotive: { label: 'Remotive', site: 'https://remotive.com' },
};

export const LEVELS: Record<string, string> = {
  debutant: 'Accessible aux débutants',
  intermediaire: 'Niveau intermédiaire',
  confirme: 'Profil confirmé',
};

export type Opportunity = {
  id: number;
  source: string;
  url: string;
  title: string;
  summary: string | null;
  category: string;
  skills: string[];
  level: string | null;
  language: string;
  budget: string | null;
  budget_fcfa: string | null;
  bids_count: number | null;
  published_at: string;
  first_seen_at: string;
  pinned?: boolean;
};
