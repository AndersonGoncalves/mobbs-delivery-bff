import { signLalamoveRequest } from '../infra/lalamove-signer';
import { extractRawDataSegment, verifyLalamoveWebhookSignature } from './lalamove-webhook-verifier';

const SECRET = 'sk_test_secret';
const PATH = '/webhooks/lalamove';

function signed(dataJson: string, timestamp = 1700000000) {
  const signature = signLalamoveRequest({ secret: SECRET, timestamp: String(timestamp), method: 'POST', path: PATH, body: dataJson });
  const rawBody = `{"apiKey":"pk_test_1","timestamp":${timestamp},"signature":"${signature}","eventType":"ORDER_STATUS_CHANGED","data":${dataJson}}`;
  return { rawBody, envelope: JSON.parse(rawBody) };
}

describe('verifyLalamoveWebhookSignature (specs/0307 REQ-13)', () => {
  it('extrai o trecho bruto de "data", mesmo com chaves e aspas dentro de strings', () => {
    expect(extractRawDataSegment('{"a":1,"data": {"x":"}{\\"","y":[1,2]},"z":2}')).toBe('{"x":"}{\\"","y":[1,2]}');
  });

  it('AC-12: assinatura correta é aceita', () => {
    const { rawBody, envelope } = signed('{"order":{"orderId":"1","status":"PICKED_UP"}}');
    expect(verifyLalamoveWebhookSignature({ envelope, rawBody, secret: SECRET, path: PATH })).toBe(true);
  });

  it('AC-12: assinatura com outro secret, corpo alterado ou ausente é recusada', () => {
    const { rawBody, envelope } = signed('{"order":{"orderId":"1","status":"PICKED_UP"}}');
    expect(verifyLalamoveWebhookSignature({ envelope, rawBody, secret: 'outro', path: PATH })).toBe(false);
    const tampered = rawBody.replace('PICKED_UP', 'COMPLETED');
    expect(verifyLalamoveWebhookSignature({ envelope: JSON.parse(tampered), rawBody: tampered, secret: SECRET, path: PATH })).toBe(false);
    expect(verifyLalamoveWebhookSignature({ envelope: { ...envelope, signature: undefined }, rawBody, secret: SECRET, path: PATH })).toBe(false);
  });
});
