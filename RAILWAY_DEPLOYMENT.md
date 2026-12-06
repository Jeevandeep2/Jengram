# Jengram Next on Railway Free

This guide uses Railway for the web service, API, PostgreSQL, and one private S3-compatible bucket. It is a hobby/demo deployment; Railway Free currently provides $1/month in resource credit, sleeps idle services, and stops services when the credit is exhausted. Chat connections and traffic consume resources, so this plan cannot guarantee uninterrupted availability. Review Railway's [current Free plan limits](https://docs.railway.com/pricing/free-plan) before inviting users.

## 1. Connect the account

Open [Railway](https://railway.com/login), sign in, and connect GitHub. Create a project from `Jeevandeep2/Jengram`, branch `jengram-next`. Select the repository root as the build context for both Docker services; the monorepo Dockerfiles need the root `package.json` and lockfile.

## 2. Add the three services and bucket

Create:

1. A PostgreSQL service named `Postgres`.
2. An API service from the repository, using `apps/api/Dockerfile`.
3. A web service from the same repository, using `apps/web/Dockerfile`.
4. One Railway Bucket in the same region as the app services when available.

The API and web services plus PostgreSQL fit Railway Free's three-service limit. Use the database's included volume for PostgreSQL; do not add a second volume. Use the bucket for all media. Railway buckets are private, so the API proxies normal feed/profile media and signs access to encrypted message attachments. Do not enable public bucket access; Railway does not currently support it.

## 3. Configure API variables

In the API service Variables panel, set:

```dotenv
NODE_ENV=production
PORT=4000
TRUST_PROXY=true
COOKIE_SECURE=true
STORAGE_DRIVER=s3
S3_REGION=<Bucket REGION reference>
S3_ENDPOINT=<Bucket ENDPOINT reference>
S3_BUCKET=<Bucket BUCKET reference>
S3_PRIVATE_BUCKET=<the same Bucket BUCKET reference>
S3_ACCESS_KEY=<Bucket ACCESS_KEY_ID reference>
S3_SECRET_KEY=<Bucket SECRET_ACCESS_KEY reference>
S3_FORCE_PATH_STYLE=false
```

Use Railway's variable-reference picker for each bucket reference so credentials stay inside Railway. Leave `S3_PUBLIC_URL` unset. Keep `ADMIN_EMAILS` restricted to the intended admin account. `DATABASE_URL` should reference `Postgres.DATABASE_URL` using Railway's variable picker. The API listens on port 4000 and needs no public domain.

## 4. Allow browser uploads from the generated site

After the web service has a public domain, configure bucket CORS for that exact HTTPS origin. Browser uploads use presigned `PUT` URLs, and encrypted-message downloads use signed `GET` URLs. Save this as `railway-bucket-cors.json` after replacing the origin:

```json
{
  "CORSRules": [
    {
      "AllowedOrigins": ["https://YOUR-WEB-SERVICE.up.railway.app"],
      "AllowedMethods": ["GET", "PUT"],
      "AllowedHeaders": ["Content-Type"],
      "MaxAgeSeconds": 3600
    }
  ]
}
```

Use AWS CLI `s3api put-bucket-cors` with the bucket's `BUCKET`, `ENDPOINT`, `ACCESS_KEY_ID`, and `SECRET_ACCESS_KEY` values from Railway. Enter credentials only in your local shell environment; don't commit them or paste them into chat. Railway documents this [bucket CORS setup](https://docs.railway.com/storage-buckets/uploading-serving#configuring-cors-to-upload-files-from-a-browser). Test a photo upload and encrypted chat image after setting CORS.

## 5. Configure web variables and hostname

Set these web service variables:

```dotenv
API_UPSTREAM=api.railway.internal:4000
NGINX_ENVSUBST_FILTER=^(API_UPSTREAM|PORT)$
```

Railway provides the public `PORT` variable. Add a Railway-generated public domain to the **web** service only. The web proxy forwards API, media, and WebSocket requests to the private API on the same browser origin, so login cookies and origin validation use that public web host automatically.

## 6. Preserve and migrate local data

The existing Next database is about 9.5 MB and its current local media directory is about 88 MB, within Railway's listed 0.5 GB volume and 10 GB bucket limits. These local records do **not** appear in the new Railway database automatically. Before sharing the URL, export the local PostgreSQL database, import it into Railway, and upload the existing media objects to the bucket while preserving their keys. Keep local Docker volumes intact until hosted login, profile media, posts, and encrypted message history have been checked.

## 7. Verify before sharing

After all services deploy, check the generated web URL and its `/health` route. Then verify registration, login/logout, posting and image upload, profile avatars, follow actions, and real-time chat between two separate browser profiles. Confirm encrypted-message images are served only through the membership-checked endpoint. Confirm the Railway usage panel remains within the Free allowance; if credit is exhausted, Railway pauses services until the next cycle.

The repository currently has no Railway account session. Deployment and the generated public hostname require the owner to connect Railway/GitHub and create the services. Do not paste bucket or database secrets into chat or commit them to Git.
