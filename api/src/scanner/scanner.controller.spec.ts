import { ScannerService } from './scanner.service.js';
import { Test, TestingModule } from '@nestjs/testing';
import { ScannerController } from './scanner.controller.js';

describe('ScannerController', () => {
  let controller: ScannerController;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      controllers: [ScannerController],
      providers: [{ provide: ScannerService, useValue: {} }],
    }).compile();

    controller = module.get<ScannerController>(ScannerController);
  });

  it('should be defined', () => {
    expect(controller).toBeDefined();
  });
});