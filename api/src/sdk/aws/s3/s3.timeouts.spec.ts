import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { buffer } from "node:stream/consumers";
import { ConfigService } from "@nestjs/config";
import { PinoLogger } from "nestjs-pino";
import { S3Service } from "./s3.service";

jest.mock("./s3.timeouts", () => ({
  ...jest.requireActual<object>("./s3.timeouts"),
  S3_REQUEST_TIMEOUT_MS: 100,
  S3_BULK_REQUEST_TIMEOUT_MS: 400,
  S3_STREAM_TIMEOUT_MS: 300,
}));

/** A local stand-in for S3 that can leave requests without an answer. */
describe("S3Service when S3 does not answer", () => {
  let answer: (req: IncomingMessage, res: ServerResponse, request: number) => void;
  let requests: number;
  let server: Server;
  let service: S3Service;

  const answered = (res: ServerResponse) => res.writeHead(200, { "content-length": "0" }).end();

  beforeEach(async () => {
    requests = 0;
    server = createServer((req, res) => {
      req.resume();
      answer(req, res, ++requests);
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    process.env.AWS_ENDPOINT_URL_S3 = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const values: Record<string, string> = {
      "aws.region": "us-east-1",
      "aws.s3Bucket": "test-bucket",
      "aws.accessKeyId": "AKIA_TEST",
      "aws.secretAccessKey": "SECRET_TEST",
    };
    const config = { get: (key: string) => values[key], getOrThrow: (key: string) => values[key] };
    const logger = { setContext: jest.fn(), error: jest.fn() };
    service = new S3Service(config as unknown as ConfigService, logger as unknown as PinoLogger);
  });

  afterEach(() => {
    delete process.env.AWS_ENDPOINT_URL_S3;
    server.closeAllConnections();
    server.close();
  });

  it("tries again when a request gets no answer", async () => {
    answer = (_req, res, request) => {
      if (request > 1) answered(res);
    };

    await expect(service.headObject("photos/a")).resolves.toMatchObject({ exists: true });
    expect(requests).toBe(2);
  });

  it("gives up after three tries instead of waiting forever", async () => {
    answer = () => undefined;

    await expect(service.headObject("photos/a")).rejects.toThrow("Failed to fetch object metadata");
    expect(requests).toBe(3);
  });

  it("stops reading an object that stalls halfway", async () => {
    answer = (_req, res) => void res.writeHead(200, { "content-length": "10" }).write("half");

    const object = await service.getObjectStream("evidence/a");
    await expect(buffer(object!.body)).rejects.toThrow();
  });

  it("gives a large batch of deletes longer, since S3 answers only when it is done", async () => {
    answer = (_req, res) => void setTimeout(() => res.end("<DeleteResult></DeleteResult>"), 250);
    const keys = Array.from({ length: 101 }, (_, i) => `photos/${i}`);

    await expect(service.deleteObjects(keys)).resolves.toEqual({ deleted: keys, failed: [] });
    expect(requests).toBe(1);
  });

  it("does not keep someone who deletes one photo waiting that long", async () => {
    answer = () => undefined;
    const startedAt = Date.now();

    await expect(service.deleteObjects(["photos/a", "photos/b"])).rejects.toThrow("Failed to delete a batch");
    expect(Date.now() - startedAt).toBeLessThan(3 * 400);
  });
});
