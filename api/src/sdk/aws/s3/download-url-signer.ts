import { GetObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { S3RequestPresigner, getSignedUrl } from "@aws-sdk/s3-request-presigner";

const SAMPLE_KEY = "sample";

/** The path characters S3 wants escaped, "/" aside: more than encodeURIComponent escapes. */
const encodePathSegment = (segment: string): string =>
  encodeURIComponent(segment).replace(/[!'()*]/g, (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`);

/** What every download URL of the bucket shares: all but the key and the signature. */
interface UnsignedDownload {
  hostname: string;
  /** Before the key: "/", or "/<bucket>/" for a bucket whose name can't be a host name. */
  pathPrefix: string;
  query: Record<string, string>;
}

/**
 * Signs the URLs that read objects, which a photo page needs 100 of. They are
 * the URLs `getSignedUrl` makes, for a fraction of the CPU: that function
 * builds each request with the client's whole middleware stack, though only
 * the key differs. Here it builds one, and every other URL costs its signature.
 */
export class DownloadUrlSigner {
  private readonly presigner: S3RequestPresigner;
  private unsigned?: Promise<UnsignedDownload>;

  constructor(
    private readonly client: S3Client,
    private readonly bucket: string,
  ) {
    this.presigner = new S3RequestPresigner({ ...client.config });
  }

  async sign(key: string, expiresIn: number): Promise<string> {
    this.unsigned ??= this.buildUnsigned().catch((error: unknown) => {
      this.unsigned = undefined; // Credentials may be back for the next URL.
      throw error;
    });
    const { hostname, pathPrefix, query } = await this.unsigned;
    const path = pathPrefix + key.split("/").map(encodePathSegment).join("/");

    const signed = await this.presigner.presign(
      { method: "GET", protocol: "https:", hostname, path, query: { ...query }, headers: { host: hostname } },
      { expiresIn },
    );
    const parameters = Object.entries(signed.query ?? {}).sort(([a], [b]) => (a < b ? -1 : 1));
    return `https://${hostname}${path}?${parameters.map(([name, value]) => `${name}=${encodeURIComponent(String(value))}`).join("&")}`;
  }

  private async buildUnsigned(): Promise<UnsignedDownload> {
    const url = new URL(
      await getSignedUrl(this.client, new GetObjectCommand({ Bucket: this.bucket, Key: SAMPLE_KEY })),
    );
    return {
      hostname: url.hostname,
      pathPrefix: url.pathname.slice(0, -SAMPLE_KEY.length),
      query: Object.fromEntries([...url.searchParams].filter(([name]) => !name.startsWith("X-Amz-"))),
    };
  }
}
