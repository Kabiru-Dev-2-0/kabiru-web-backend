import { Body, Controller, Get, Inject, Post } from '@nestjs/common';
import { ClientProxy } from '@nestjs/microservices';
import { firstValueFrom, timeout } from 'rxjs';

@Controller('ai')
export class AiController {
  constructor(@Inject('AI_CLIENT') private readonly aiClient: ClientProxy) {}

  @Get('health')
  health() {
    return firstValueFrom(
      this.aiClient.send('ai.health', {}).pipe(timeout(10000)),
    );
  }

  @Get('ollama-status')
  ollamaStatus() {
    return firstValueFrom(
      this.aiClient.send('ai.ollama.status', {}).pipe(timeout(10000)),
    );
  }

  @Post('generate')
  generate(@Body() body: Record<string, unknown>) {
    return firstValueFrom(
      this.aiClient.send('ai.generate', body).pipe(timeout(120000)),
    );
  }

  @Post('submit')
  submit(@Body() body: Record<string, unknown>) {
    return firstValueFrom(
      this.aiClient.send('ai.submit', body).pipe(timeout(120000)),
    );
  }
}
