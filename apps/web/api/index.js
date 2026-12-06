import app from '@jengram/api';

export default async function handler(request, response) {
  await app.ready();
  app.server.emit('request', request, response);
}
