import { IsNotEmpty, IsString, MaxLength } from 'class-validator';

export class ImportRepositoryDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(500)
  url!: string;
}