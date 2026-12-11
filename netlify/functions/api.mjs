import { getStore } from '@netlify/blobs';
import { createRouter } from '../../router.js';
import { createApi } from '../lib/api.js';

export default createApi({
  getStore: () => getStore({name:'astra-private',consistency:'strong'}),
  complete: createRouter(),
  origin: () => process.env.APP_ORIGIN || process.env.URL
});

export const config = {path:'/api/*'};
