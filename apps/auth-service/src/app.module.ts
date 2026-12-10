import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { AppController } from './app.controller';
import { AuthService } from './auth.service';
import { PrismaModule } from './prisma/prisma.module';
import { TokenCryptoService } from './crypto/token-crypto.service';
import { TokenService } from './token/token.service';
import { GoogleAuthService } from './google/google-auth.service';

@Module({
  imports: [PrismaModule, JwtModule.register({})],
  controllers: [AppController],
  providers: [TokenCryptoService, TokenService, GoogleAuthService, AuthService],
})
export class AppModule {}
