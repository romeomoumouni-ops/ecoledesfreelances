'use client';

// Indique aux composants de l'appli si le compte connecté est un compte
// « formation seule » (sans accompagnement : ni coachs, ni lives, ni suivi,
// ni communauté). Fourni par AppShell.

import { createContext, useContext } from 'react';

const FormationOnlyContext = createContext(false);

export const FormationOnlyProvider = FormationOnlyContext.Provider;

export function useFormationOnly(): boolean {
  return useContext(FormationOnlyContext);
}
