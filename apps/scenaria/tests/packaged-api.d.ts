// Browser rehearsals load the built Nest module. Type-check it against its source
// before the separate build job has emitted JavaScript.
declare module '*/dist/node/apps/scenaria/api/http.js' {
  export const createApi: typeof import('../api/http.ts').createApi;
}
