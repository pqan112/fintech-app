import { Module } from '@nestjs/common';
import { PrismaService } from './prisma.service.js';

@Module({
  providers: [
    {
      provide: PrismaService,
      useFactory: () => {
        const url = process.env.DATABASE_URL;
        // Fail at startup with a clear message, not at the first query with a vague one.
        if (!url)
          throw new Error('DATABASE_URL is not set: copy apps/api/.env.example to apps/api/.env');
        return new PrismaService(url);
      },
    },
  ],
  exports: [PrismaService],
})
export class PrismaModule {}
