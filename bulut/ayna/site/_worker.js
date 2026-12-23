/* Motorun ikinci adresi (pages.dev): bazı internet sağlayıcıları workers.dev'i engelliyor. İstekler olduğu gibi motora geçer */
export default { fetch: (req, env) => env.MOTOR.fetch(req) };
