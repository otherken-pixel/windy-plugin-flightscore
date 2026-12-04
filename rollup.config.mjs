import commonjs from '@rollup/plugin-commonjs';
import resolve from '@rollup/plugin-node-resolve';
import terser from '@rollup/plugin-terser';
import typescript from '@rollup/plugin-typescript';
import svelte from 'rollup-plugin-svelte';
import serve from 'rollup-plugin-serve';
import sveltePreprocess from 'svelte-preprocess';
import {
  certificatePEM,
  keyPEM,
  transformCodeToESMPlugin,
} from '@windycom/plugin-devtools';

const isServe = Boolean(process.env.SERVE);

const basePlugins = () => [
  svelte({
    preprocess: sveltePreprocess({ sourceMap: isServe }),
    compilerOptions: { dev: isServe },
    emitCss: false,
  }),
  resolve({
    browser: true,
    dedupe: ['svelte'],
    extensions: ['.mjs', '.js', '.ts', '.svelte', '.json'],
  }),
  commonjs(),
  typescript({
    tsconfig: './tsconfig.json',
    include: ['src/**/*.ts'],
    sourceMap: isServe,
    inlineSources: isServe,
  }),
  transformCodeToESMPlugin(),
];

const config = [
  {
    input: 'src/plugin.svelte',
    external: (id) => id.startsWith('@windy/'),
    output: {
      file: 'dist/plugin.js',
      format: 'es',
      sourcemap: isServe,
    },
    plugins: [
      ...basePlugins(),
      ...(isServe
        ? [
            serve({
              contentBase: 'dist',
              host: 'localhost',
              port: 9999,
              https: {
                key: keyPEM,
                cert: certificatePEM,
              },
              headers: {
                'Access-Control-Allow-Origin': '*',
              },
            }),
          ]
        : []),
    ],
  },
  ...(isServe
    ? []
    : [
        {
          input: 'src/plugin.svelte',
          external: (id) => id.startsWith('@windy/'),
          output: {
            file: 'dist/plugin.min.js',
            format: 'es',
            sourcemap: false,
          },
          plugins: [...basePlugins(), terser()],
        },
      ]),
];

export default config;
