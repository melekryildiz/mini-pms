const amqp = require('amqplib');

const JOB_QUEUE = 'mpms.calculation.jobs';
const DEAD_LETTER_EXCHANGE = 'mpms.calculation.jobs.dlx';
const DEAD_LETTER_QUEUE = 'mpms.calculation.jobs.dead';

async function setupDeadLetterTopology() {
  const url =
    process.env.RABBITMQ_URL ??
    'amqp://mpms:mpms_dev_password@localhost:5672';

  const connection = await amqp.connect(url);

  try {
    const channel = await connection.createChannel();

    try {
      // 1. RabbitMQ, reddedilen ana kuyruk mesajlarını bu exchange'e yollar.
      // Fanout, bağlı kuyruklara yönlendirirken routing key'e bakmaz.
      await channel.assertExchange(DEAD_LETTER_EXCHANGE, 'fanout', {
        durable: true,
      });

      // 2. Hata mesajlarının saklanacağı kuyruk.
      // Outbox'ın ikinci client'ı da bu kuyruğu durable olarak tanımlıyor.
      await channel.assertQueue(DEAD_LETTER_QUEUE, {
        durable: true,
      });

      // 3. Mesajın exchange'den hata kuyruğuna geçmesini sağlayan bağlantı.
      // Fanout için routing key kullanılmadığından boş string veriyoruz.
      await channel.bindQueue(
        DEAD_LETTER_QUEUE,
        DEAD_LETTER_EXCHANGE,
        '',
      );

      // 4. Ana kuyruğu, mevcut üretici ve tüketiciyle aynı ayarlarla bildir.
      // Böylece kurulum sırasında üç parçanın uyumunu da kontrol ederiz.
      await channel.assertQueue(JOB_QUEUE, {
        durable: true,
        arguments: {
          'x-dead-letter-exchange': DEAD_LETTER_EXCHANGE,
        },
      });

      console.log(
        `${JOB_QUEUE} → ${DEAD_LETTER_EXCHANGE} → ${DEAD_LETTER_QUEUE}`,
      );
    } finally {
      await channel.close().catch(() => {
        // Broker bir assertion hatası nedeniyle kanalı kapatmış olabilir.
        // Asıl hatanın üstüne ikinci bir kapanış hatası yazma.
      });
    }
  } finally {
    await connection.close();
  }
}

setupDeadLetterTopology().catch((error) => {
  console.error('Calculation dead-letter kurulumu başarısız:', error.message);
  process.exitCode = 1;
});