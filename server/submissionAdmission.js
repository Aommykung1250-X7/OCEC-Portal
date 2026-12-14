export function submissionAdmission({ maxInFlight, maxPerIp }) {
  let active = 0;
  const clients = new Map();
  return async (request, reply) => {
    const ip = request.ip;
    const clientActive = clients.get(ip) || 0;
    if (active >= maxInFlight || clientActive >= maxPerIp) {
      return reply.header('Retry-After', '3').code(429).send({ error: 'ระบบกำลังรับข้อมูลจำนวนมาก กรุณารอสักครู่แล้วลองส่งอีกครั้ง' });
    }
    active += 1;
    clients.set(ip, clientActive + 1);
    const release = () => {
      reply.raw.off('finish', release);
      reply.raw.off('close', release);
      active -= 1;
      const remaining = clients.get(ip) - 1;
      if (remaining) clients.set(ip, remaining);
      else clients.delete(ip);
    };
    reply.raw.once('finish', release);
    reply.raw.once('close', release);
  };
}
