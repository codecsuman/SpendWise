import { connectDB } from './config/database.js'
import { env } from './config/env.js'
import { logger } from './config/logger.js'
import { connectRedis, closeRedis } from './config/redis.js'
import app from './app.js'
import { startGoalReminderScheduler } from './queues/notification.queue.js'
import { startRecurringScheduler } from './queues/recurringTransaction.queue.js'

async function startServer(): Promise<void> {
  // Connect to MongoDB
  await connectDB()

  // Optional speed layer. Never blocks startup.
  connectRedis()

  // Turns due recurring rules into real transactions. Needs the database, so
  // it starts after connectDB and before the HTTP port opens.
  startRecurringScheduler()
  startGoalReminderScheduler()

  // Start HTTP server
  app.listen(env.PORT, () => {
    logger.info({ port: env.PORT, env: env.NODE_ENV }, 'Server listening')
  })
}

// Render and most hosts send SIGTERM before stopping the container.
process.on('SIGTERM', async () => {
  await closeRedis()
  process.exit(0)
})

startServer().catch((err) => {
  logger.error({ err }, 'Failed to start server')
  process.exit(1)
})
