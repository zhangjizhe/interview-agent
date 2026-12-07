import { Module } from '@nestjs/common';
import { RedisShortTermMemory } from './short-term/redis-memory.store';
import { MilvusLongTermMemory } from './long-term/milvus-memory.store';
import { QdrantLongTermMemory } from './long-term/qdrant-memory.store';
import { Mem0CloudMemory } from './long-term/mem0.store';
import { MemoryService } from './memory.service';
import { LlmModule } from '../llm/llm.module';

@Module({
  imports: [LlmModule],
  providers: [
    RedisShortTermMemory,
    MilvusLongTermMemory,
    QdrantLongTermMemory,
    Mem0CloudMemory,
    MemoryService,
  ],
  exports: [MemoryService, MilvusLongTermMemory, QdrantLongTermMemory, Mem0CloudMemory],
})
export class MemoryModule {}