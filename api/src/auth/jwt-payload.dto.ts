export class JwtPayloadDto {
  sub: string;
  iat?: number;
  exp?: number;
  /**
   * The Auth0 application the token was issued to: the mobile app
   * (`AUTH0_NATIVE_CLIENT_ID`), or the admin dashboard (`AUTH0_ADMIN_CLIENT_ID`).
   */
  azp?: string;
  /** Auth0's grant type; `client-credentials` marks a machine-to-machine token, which is refused. */
  gty?: string;
}
