// Espace « formation seule » (/mes-cours) : ceux qui ont acheté UNIQUEMENT la
// formation (sans l'accompagnement) n'ont accès qu'aux pages ci-dessous.
// Tout le reste (lives, suivi hebdomadaire, communauté, coachs, notifications…)
// leur est fermé par le middleware. Liste blanche : une page oubliée ici reste
// fermée, jamais ouverte par erreur.

export type Space = 'full' | 'formation';

/** Page de connexion dédiée à l'espace formation. */
export const FORMATION_LOGIN = '/mes-cours';

/** Seules pages ouvertes à un compte « formation seule ». */
export const FORMATION_PATHS = [
  '/tableau-de-bord',
  '/mes-formations',
  '/cours',
  '/objectif',
  '/super-coach',
  '/ai-post-maker',
  '/opportunites',
  '/parametres',
  '/aide',
];

export function isFormationPath(path: string): boolean {
  return FORMATION_PATHS.some((p) => path === p || path.startsWith(p + '/'));
}

/** Mémo (non sensible) : ce navigateur appartient à l'espace formation →
 *  une session expirée renvoie vers /mes-cours plutôt que /connexion. */
export const SPACE_COOKIE = 'edf_esp';
