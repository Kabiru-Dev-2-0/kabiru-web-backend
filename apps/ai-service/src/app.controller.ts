import { Body, Controller, Get, Post } from '@nestjs/common';
import { MessagePattern, Payload } from '@nestjs/microservices';
import { AppService, GenerateChatDto, GenerateHintDto } from './app.service';

@Controller()
export class AppController {
  constructor(private readonly appService: AppService) {}

  // HTTP endpoints (for direct testing with Hoppscotch / Postman / curl)
  @Get('health')
  healthHttp() {
    return this.health();
  }

  @Post('generate')
  async generateHttp(@Body() body: any) {
    return this.generate(body);
  }

  @Post('submit')
  async submitCodeHttp(@Body() body: any) {
    return this.submitCode(body);
  }

  @Get('ollama-status')
  async ollamaStatusHttp() {
    return this.ollamaStatus();
  }

  // GEMINI HINT
  @Post('v1/ai/hints')
  @Post('hints')
  async generateHintHttp(@Body() body: GenerateHintDto) {
    return this.appService.generateHint(body);
  }

  // GEMINI CHATBOT (RAG)
  @Post('v1/ai/chat')
  @Post('chat')
  async generateChatHttp(@Body() body: GenerateChatDto) {
    return this.appService.generateChat(body);
  }

  // TCP Microservice message patterns (for internal service-to-service communication)
  @MessagePattern({ cmd: 'health' })
  @MessagePattern('ai.health')
  @MessagePattern('ai.health.check')
  health() {
    return { status: 'ok', service: 'ai-service', timestamp: new Date().toISOString() };
  }

  @MessagePattern({ cmd: 'generate' })
  @MessagePattern('ai.generate')
  async generate(@Payload() payload: any) {
    const data =
      payload && typeof payload === 'object' && 'data' in payload && payload.data
        ? payload.data
        : payload;
    const prompt = typeof data === 'string' ? data : (data?.prompt ?? '');
    const systemContext = typeof data === 'string' ? undefined : data?.systemContext;
    return this.appService.generate(prompt, systemContext);
  }

  @MessagePattern({ cmd: 'submit' })
  @MessagePattern({ cmd: 'submit_code' })
  @MessagePattern({ cmd: 'submitCode' })
  @MessagePattern('ai.submit')
  @MessagePattern('ai.submit_code')
  @MessagePattern('ai.submitCode')
  async submitCode(@Payload() payload: any) {
    const data =
      payload && typeof payload === 'object' && 'data' in payload && payload.data
        ? payload.data
        : payload;
    const soal = data?.soal ?? data?.question ?? '';
    const expectedOutput = data?.expectedOutput ?? '';
    const studentCode = data?.studentCode ?? data?.code ?? '';
    const hintUsage = Number(data?.hintUsage ?? 0);
    const testId = data?.testId;
    const userId = payload?.meta?.actor?.userId ?? data?.userId;
    const sessionId = data?.sessionId;
    return this.appService.submitCode(
      soal,
      expectedOutput,
      studentCode,
      hintUsage,
      testId,
      userId,
      sessionId,
    );
  }

  @MessagePattern({ cmd: 'ollama_status' })
  @MessagePattern('ai.ollama.status')
  async ollamaStatus() {
    return this.appService.checkOllamaConnection();
  }

  /// GEMINI HINT (TCP CONTRACT)
  @MessagePattern('ai.hint.generate')
  @MessagePattern({ cmd: 'ai.hint.generate' })
  async generateHintTcp(@Payload() payload: any) {
    const data =
      payload && typeof payload === 'object' && 'data' in payload && payload.data
        ? payload.data
        : payload;
    const actorUserId = payload?.meta?.actor?.userId;
    return this.appService.generateHint({
      ...data,
      userId: data?.userId ?? actorUserId,
    });
  }

  /// GEMINI CHATBOT (TCP CONTRACT)
  @MessagePattern('ai.chat.generate')
  @MessagePattern({ cmd: 'ai.chat.generate' })
  async generateChatTcp(@Payload() payload: any) {
    const data =
      payload && typeof payload === 'object' && 'data' in payload && payload.data
        ? payload.data
        : payload;
    const actorUserId = payload?.meta?.actor?.userId;
    return this.appService.generateChat({
      ...data,
      userId: data?.userId ?? actorUserId,
    });
  }
}