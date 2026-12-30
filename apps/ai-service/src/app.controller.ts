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

  // GEMINI HINT (HTTP)
  @Post('v1/ai/hints')
  async generateHintHttp(@Body() body: GenerateHintDto) {
    return this.appService.generateHint(body);
  }

  @Post('hints')
  async generateHintHttpAlias(@Body() body: GenerateHintDto) {
    return this.appService.generateHint(body);
  }

  // GEMINI CHATBOT (RAG - HTTP)
  @Post('v1/ai/chat')
  async generateChatHttp(@Body() body: GenerateChatDto) {
    return this.appService.generateChat(body);
  }

  @Post('chat')
  async generateChatHttpAlias(@Body() body: GenerateChatDto) {
    return this.appService.generateChat(body);
  }

  // TCP Microservice message patterns (1 pattern per method)
  @MessagePattern('ai.health.check')
  healthCheckTcp() {
    return this.health();
  }

  @MessagePattern('ai.health')
  healthTcpAlias() {
    return this.health();
  }

  @MessagePattern({ cmd: 'health' })
  health() {
    return { status: 'ok', service: 'ai-service', timestamp: new Date().toISOString() };
  }

  @MessagePattern('ai.generate')
  async generateTcp(@Payload() payload: any) {
    return this.generate(payload);
  }

  @MessagePattern({ cmd: 'generate' })
  async generate(@Payload() payload: any) {
    const data =
      payload && typeof payload === 'object' && 'data' in payload && payload.data
        ? payload.data
        : payload;
    const prompt = typeof data === 'string' ? data : (data?.prompt ?? '');
    const systemContext = typeof data === 'string' ? undefined : data?.systemContext;
    return this.appService.generate(prompt, systemContext);
  }

  @MessagePattern('ai.submit')
  async submitCodeTcp(@Payload() payload: any) {
    return this.submitCode(payload);
  }

  @MessagePattern('ai.submit_code')
  async submitCodeTcpSnake(@Payload() payload: any) {
    return this.submitCode(payload);
  }

  @MessagePattern('ai.submitCode')
  async submitCodeTcpCamel(@Payload() payload: any) {
    return this.submitCode(payload);
  }

  @MessagePattern({ cmd: 'submit' })
  async submitCodeCmd(@Payload() payload: any) {
    return this.submitCode(payload);
  }

  @MessagePattern({ cmd: 'submit_code' })
  async submitCodeCmdSnake(@Payload() payload: any) {
    return this.submitCode(payload);
  }

  @MessagePattern({ cmd: 'submitCode' })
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

  @MessagePattern('ai.ollama.status')
  async ollamaStatusTcp() {
    return this.ollamaStatus();
  }

  @MessagePattern({ cmd: 'ollama_status' })
  async ollamaStatus() {
    return this.appService.checkOllamaConnection();
  }

  // GEMINI HINT (TCP CONTRACT)
  @MessagePattern('ai.hint.generate')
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

  @MessagePattern({ cmd: 'ai.hint.generate' })
  async generateHintTcpCmd(@Payload() payload: any) {
    return this.generateHintTcp(payload);
  }

  // GEMINI CHATBOT (TCP CONTRACT)
  @MessagePattern('ai.chat.generate')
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

  @MessagePattern({ cmd: 'ai.chat.generate' })
  async generateChatTcpCmd(@Payload() payload: any) {
    return this.generateChatTcp(payload);
  }
}