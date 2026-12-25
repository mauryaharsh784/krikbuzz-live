import { createECDH } from 'node:crypto';
const e = createECDH('prime256v1');
e.generateKeys();
console.log(`VAPID_PUBLIC_KEY=${e.getPublicKey('base64url')}\nVAPID_PRIVATE_KEY=${e.getPrivateKey('base64url').padStart(43, 'A')}`);
