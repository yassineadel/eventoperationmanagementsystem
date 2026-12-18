import { alertOps } from '../../utils/alerts'
import { Worker } from 'bullmq'
import { createEmailRedis } from './email.redis'
import { env } from '../../config/env'
import { transporter } from '../../config/mailer'
import type { EmailJob } from './email.queue'

export const startEmailWorker = () => {
  // A worker needs its own Redis connection (it waits on Redis while the queue is empty)
  const connection = createEmailRedis(env.REDIS_URL)

  const worker = new Worker<EmailJob>(
    'email',
    // This runs once per email job. If it throws, BullMQ retries it later.
    async (job) => {
      const { to, subject, html } = job.data
      await transporter.sendMail({ from: `"Hafletna" <${env.MAIL_USER}>`, to, subject, html })
    },
    // drainDelay: when the queue is empty, check Redis every 30s instead of every 5s.
    // This saves your Upstash free-plan request limit.
    { connection, drainDelay: 30 },
  )

  worker.on('error', () => alertOps('email_worker_error'))
  worker.on('failed', job => {
    if (!job || job.attemptsMade >= (job.opts.attempts ?? 1)) {
      alertOps('email_delivery_failed')
    }
  })
}
