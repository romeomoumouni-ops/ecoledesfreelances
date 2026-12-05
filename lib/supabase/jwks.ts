// Clé PUBLIQUE de signature des jetons Supabase (ES256), publiée sur
// https://<projet>.supabase.co/auth/v1/.well-known/jwks.json.
// Avec elle, `auth.getClaims({ keys })` vérifie le jeton de l'élève sur place,
// sans aller-retour vers le serveur d'authentification (≈ 200 ms gagnés par page).
// Si Supabase change de clé, getClaims retélécharge le jeu de clés tout seul.
export const SUPABASE_JWKS = [
  {
    alg: 'ES256',
    crv: 'P-256',
    ext: true,
    key_ops: ['verify'],
    kid: '5b090acf-b96b-4f4a-9db6-0c790c8a5381',
    kty: 'EC',
    use: 'sig',
    x: 'aktNQMPFi3539gGrANOhYMiyTpL5vaem7zKV8nEtkqc',
    y: 'FX5esvFq92qug-1uk-qmsZ63br4ul1EYm7CciiOsAqE',
  },
];
