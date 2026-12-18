import { env } from './config/env'
import app from './app'
import { startHoldExpiryWorker } from './modules/inventory/inventory.service'
import { startPaymentWorker } from './modules/payments/payments.service'
import { startEmailWorker } from './modules/platform/email.worker'
import { startAccountDeletionWorker } from './modules/auth/account-deletion.worker'
import { syncKnowledgeInBackground } from './modules/intelligence/knowledge/indexer'
import { attachVoice } from './modules/intelligence/chat/voice'

const server = app.listen(env.PORT, () => {
  console.log(`Server running on port ${env.PORT} in ${env.NODE_ENV} mode`)
})

// Voice chat: the WebSocket at /api/assistant/voice shares the API's port
const aiEnabled = env.NODE_ENV !== 'production' || env.ENABLE_AI === 'true'
if (aiEnabled) attachVoice(server)

// Give expired checkout holds back to the pool (FR-TKT-10)
startHoldExpiryWorker()

// Cancel abandoned orders and recover payments whose confirmation was lost (FR-CHK-09, FR-PAY-05)
startPaymentWorker()

// Send queued emails in the background, retrying failures (NFR-10)
startEmailWorker()

// Anonymise accounts 14 days after the user asked to delete them
startAccountDeletionWorker()

// Bring the chatbot's knowledge base up to date: new and edited events, finished ones removed
if (aiEnabled) syncKnowledgeInBackground()
