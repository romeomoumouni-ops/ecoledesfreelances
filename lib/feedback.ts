// Recueil de feedback des élèves (page temporaire /avis) : questions partagées
// entre la page élève et l'onglet admin « Avis élèves ».

export type Option = { key: string; label: string };

export const SKILLS: Option[] = [
  { key: 'affiches', label: "Création d'affiches & vidéos IA" },
  { key: 'copywriting', label: 'Copywriting IA' },
  { key: 'montage', label: 'Montage vidéo & IA' },
  { key: 'website', label: 'Création de sites web IA' },
  { key: 'comeup', label: 'Vendre sur ComeUp' },
  { key: 'prospection', label: 'Prospection de clients' },
  { key: 'mindset', label: 'Le mindset du freelance' },
];

export const LAUNCHED: Option[] = [
  { key: 'affiches', label: "Création d'affiches & vidéos IA" },
  { key: 'copywriting', label: 'Copywriting IA' },
  { key: 'montage', label: 'Montage vidéo & IA' },
  { key: 'website', label: 'Création de sites web IA' },
  { key: 'plusieurs', label: 'Plusieurs compétences' },
  { key: 'pas_encore', label: 'Je ne me suis pas encore lancé(e)' },
];

export const CLIENTS: Option[] = [
  { key: '0', label: 'Aucun pour le moment' },
  { key: '1', label: '1 client' },
  { key: '2-5', label: '2 à 5 clients' },
  { key: '6-10', label: '6 à 10 clients' },
  { key: '10+', label: 'Plus de 10 clients' },
];

export const REVENUE: Option[] = [
  { key: '0', label: 'Rien pour le moment' },
  { key: '<50k', label: 'Moins de 50 000 FCFA' },
  { key: '50-200k', label: '50 000 à 200 000 FCFA' },
  { key: '200-500k', label: '200 000 à 500 000 FCFA' },
  { key: '500k-1M', label: '500 000 à 1 000 000 FCFA' },
  { key: '1M+', label: 'Plus de 1 000 000 FCFA' },
];

export type FeedbackAnswers = {
  avis: string;
  liked: boolean | null;
  rating: number | null;
  skill_fav: string;
  skill_launched: string;
  clients: string;
  revenue: string;
  suggestion: string;
};

export type FeedbackRow = {
  user_id: string;
  avis: string;
  liked: boolean;
  rating: number;
  skill_fav: string;
  skill_launched: string;
  clients: string;
  revenue: string;
  suggestion: string | null;
  created_at: string;
  full_name?: string | null;
  email?: string | null;
};

export function labelOf(options: Option[], key: string): string {
  return options.find((o) => o.key === key)?.label ?? key;
}

/** Répartition d'une question à choix (toutes les options, même à 0). */
export function distribution(rows: FeedbackRow[], field: 'skill_fav' | 'skill_launched' | 'clients' | 'revenue', options: Option[]) {
  const total = rows.length || 1;
  return options.map((o) => {
    const n = rows.filter((r) => r[field] === o.key).length;
    return { ...o, n, pct: Math.round((n / total) * 100) };
  });
}
